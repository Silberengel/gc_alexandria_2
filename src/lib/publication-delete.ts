/**
 * NIP-09 delete a publication index plus every chapter / subsection the viewer authored.
 */
import type { Event } from 'nostr-tools';
import { KIND } from './constants';
import { deletionDraftMany } from './drafts';
import { rememberDeletedTarget } from './deletions';
import { cacheClearPublicationStream, cacheDeleteEvent } from './nostr/cache';
import { memoryForgetEvent } from './nostr/event-memory';
import { eventAddress } from './nostr/verify';
import { collectPublicationEventsForExport } from './publication-export';
import { consumeSignFailure, publishSigned, signUnsigned } from './sign';

const CHUNK = 40;

export function ownPublicationDeleteTargets(
  root: Event,
  tree: Event[],
  pubkey: string
): Event[] {
  const pk = pubkey.trim().toLowerCase();
  if (!pk) return [];
  const out: Event[] = [];
  const seen = new Set<string>();
  for (const event of [root, ...tree]) {
    const id = event?.id?.toLowerCase();
    if (!id || seen.has(id)) continue;
    if (event.pubkey.toLowerCase() !== pk) continue;
    seen.add(id);
    out.push(event);
  }
  return out;
}

function chunkEvents(events: Event[], size: number): Event[][] {
  const out: Event[][] = [];
  for (let i = 0; i < events.length; i += size) out.push(events.slice(i, i + size));
  return out;
}

export async function deleteOwnPublicationTree(
  root: Event,
  pubkey: string,
  opts?: { seedEvents?: Event[]; onProgress?: (message: string) => void }
): Promise<{ ok: boolean; deleted: number; error?: string }> {
  if (root.kind !== KIND.PUBLICATION) {
    return { ok: false, deleted: 0, error: 'Only a publication index can be deleted as a tree.' };
  }
  const pk = pubkey.trim().toLowerCase();
  if (!pk || root.pubkey.toLowerCase() !== pk) {
    return { ok: false, deleted: 0, error: 'You can only delete your own publication.' };
  }

  opts?.onProgress?.('Collecting chapters and subsections…');
  let tree: Event[] = [];
  try {
    tree = await collectPublicationEventsForExport(root, opts?.seedEvents ?? []);
  } catch (err) {
    return {
      ok: false,
      deleted: 0,
      error: err instanceof Error ? err.message : 'Could not collect the publication tree.'
    };
  }

  const targets = ownPublicationDeleteTargets(root, tree, pk);
  if (!targets.length) {
    return { ok: false, deleted: 0, error: 'No events of yours were found in this publication.' };
  }

  let deleted = 0;
  const chunks = chunkEvents(targets, CHUNK);
  for (let i = 0; i < chunks.length; i++) {
    const batch = chunks[i]!;
    opts?.onProgress?.(
      `Deleting ${deleted + 1}–${deleted + batch.length} of ${targets.length} events…`
    );
    const signed = await signUnsigned(deletionDraftMany(batch));
    if (!signed) {
      return {
        ok: false,
        deleted,
        error: consumeSignFailure() ?? 'The deletion could not be signed.'
      };
    }
    const wrote = await publishSigned(signed);
    if (!wrote) {
      return {
        ok: false,
        deleted,
        error: 'The deletion was signed, but no relay accepted it.'
      };
    }
    for (const target of batch) {
      rememberDeletedTarget(target, signed);
      memoryForgetEvent(target.id);
      void cacheDeleteEvent(target.id);
    }
    deleted += batch.length;
  }

  try {
    await cacheClearPublicationStream(eventAddress(root));
  } catch {
    /* private mode / quota */
  }

  return { ok: true, deleted };
}
