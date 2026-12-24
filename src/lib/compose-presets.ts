import {
  getKind,
  kindPickerLabel,
  kindsWrittenBy,
} from '@silberengel/kind-compose-catalog';
import { resolveMarkup } from './markup';

export const COMPOSE_DOCUMENT_PRESETS = [
  30040, 30818, 30817, 30023, 1, 11, 1068, 1621, 31922, 31923, 30041, 30045,
  /** NKBIP-03 citation events. */
  30, 31, 32, 33
] as const;
export const COMPOSE_METADATA_KINDS = [
  0, 3, 30315, 10133, 10000, 10002, 10006, 10012, 10013, 10063, 10243
] as const;
/** Action / context kinds composed elsewhere — not offered in the picker. */
export const COMPOSE_PICKER_EXCLUDED = [
  5, 7, 819, 1985, 16374, 34259,
  /** NIP-34 issue/PR status — set from the issue thread, not the picker. */
  1630, 1631, 1632, 1633,
  /** NIP-52 calendar collection / RSVP — not top-level compose presets. */
  31924, 31925,
  /** NIP-88 poll votes — cast from the poll card, not the picker. */
  1018,
  /** NIP-53 live chat / presence — composed from the live room UI. */
  1311, 10312,
  /** NIP-37 wraps/checkpoints — Save to Draft, not the picker. */
  1234, 31234
] as const;
export const OTHER_KIND_SENTINEL = -1;

export type ComposePickerGroup = {
  id: 'documents' | 'metadata' | 'other';
  label: string;
  kinds: number[];
};

const METADATA_SET = new Set<number>(COMPOSE_METADATA_KINDS);

function byKindNumber(a: number, b: number): number {
  return a - b;
}

export function composePickerGroups(): ComposePickerGroup[] {
  const alexandriaKinds = kindsWrittenBy('alexandria');
  const excluded = new Set<number>([
    ...COMPOSE_DOCUMENT_PRESETS,
    ...COMPOSE_METADATA_KINDS,
    ...COMPOSE_PICKER_EXCLUDED
  ]);
  const otherKinds = alexandriaKinds.filter((k) => !excluded.has(k)).sort(byKindNumber);

  return [
    {
      id: 'documents',
      label: 'Documents',
      kinds: [...COMPOSE_DOCUMENT_PRESETS].sort(byKindNumber),
    },
    {
      id: 'metadata',
      label: 'Metadata',
      kinds: [...COMPOSE_METADATA_KINDS].sort(byKindNumber),
    },
    {
      id: 'other',
      label: 'Other',
      kinds: otherKinds,
    },
  ];
}

export function isMetadataComposeKind(kind: number): boolean {
  return METADATA_SET.has(kind);
}

/**
 * Whether the kind has a content slot on the wire (not encoding empty).
 * NIP-51 private ciphertext still counts — it is just not shown as a freeform body.
 */
export function hasContentField(kind: number): boolean {
  return getKind(kind)?.content?.encoding !== 'empty';
}

/**
 * Body textarea — hide for empty/json encodings and for kinds whose content is
 * app-built ciphertext (NIP-51 private tags, NIP-37 draft relays, directories,
 * reading queues, …). Those still publish non-empty content; the composer must not clear it.
 */
export function showContentBox(kind: number): boolean {
  const def = getKind(kind);
  if (!def) return false;
  if (def.content?.role === 'private_tags' || def.content?.role === 'unused') {
    return false;
  }
  const handler = def.handler ?? '';
  if (
    kind === 10013 ||
    kind === 10063 ||
    handler === 'nip37_private_relay_list' ||
    handler === 'blossom_server_list' ||
    handler.startsWith('nip51_') ||
    handler === 'reading_queue' ||
    handler === 'nkbip04_directory'
  ) {
    return false;
  }
  const encoding = def.content?.encoding;
  if (!encoding || encoding === 'empty' || encoding === 'json') return false;
  return true;
}

/**
 * Freeform body kinds may run LanguageTool. Ciphertext / list composers
 * (NIP-51 private tags, NIP-37 draft relays, directories, reading queues, …)
 * stay off — that text is not meant for a remote grammar API.
 */
export function composeGrammarEligible(kind: number | null | undefined): boolean {
  if (kind == null) return true;
  return showContentBox(kind);
}

/**
 * Djot or AsciiDoc for this compose body.
 * Plaintext kinds stay on the normal editor (NostrRichText).
 */
export function composeMarkupFormat(
  kind: number,
  content = '',
  tags?: string[][]
): 'djot' | 'asciidoc' | null {
  const format = resolveMarkup(kind, content, tags);
  if (format === 'plaintext') return null;
  return format;
}

export function composeKindLabel(kind: number): string {
  return kindPickerLabel(kind);
}
