import {
  getKind,
  mediaLivesOnlyInImeta as catalogMediaLivesOnlyInImeta
} from '@silberengel/kind-compose-catalog';
import { KIND } from './constants';
import { classifyMediaUrl } from './media';

/** NIP-68 / NIP-71 posts keep the file in `imeta`. Content is the caption only. */
export function mediaLivesOnlyInImeta(kind: number): boolean {
  return catalogMediaLivesOnlyInImeta(kind);
}

export function isPictureComposeKind(kind: number): boolean {
  return kind === KIND.PICTURE || getKind(kind)?.handler === 'picture';
}

export function isVideoComposeKind(kind: number): boolean {
  return (
    kind === KIND.VIDEO ||
    kind === KIND.SHORT_VIDEO ||
    getKind(kind)?.handler === 'nip71_video'
  );
}

const MEDIA_URL_RE = /https?:\/\/[^\s<>"']+/gi;

/** Caption with image and video URLs removed. Other links stay. */
export function captionOnly(content: string): string {
  return content
    .replace(MEDIA_URL_RE, (url) => (classifyMediaUrl(url) ? '' : url))
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

/** NIP-71 requires a title. Fall back to the caption, then a generic label. */
export function resolvedVideoTitle(title: string, caption: string): string {
  const named = title.trim();
  if (named) return named;
  const line = caption
    .split('\n')
    .map((part) => part.trim())
    .find(Boolean);
  if (line) return line.slice(0, 80);
  return 'Video';
}

function imetaMime(tag: string[]): string {
  const part = tag.find((item) => item.toLowerCase().startsWith('m '));
  return part?.slice(2).trim().toLowerCase() ?? '';
}

function imetaUrl(tag: string[]): string {
  const part = tag.find((item) => item.toLowerCase().startsWith('url '));
  return part?.slice(4).trim() ?? '';
}

/**
 * Picture and video validators require an `m` MIME. Fill one from the URL when
 * the upload arrived without a type, so a real attachment is not rejected.
 */
export function ensureMediaImetaMime(kind: number, tag: string[]): string[] {
  if (tag[0] !== 'imeta' || !mediaLivesOnlyInImeta(kind)) return tag;
  const mime = imetaMime(tag);
  const picture = isPictureComposeKind(kind);
  const want = picture ? 'image/' : 'video/';
  if (mime.startsWith(want)) return tag;
  const url = imetaUrl(tag);
  const classified = url ? classifyMediaUrl(url, mime || undefined) : null;
  const fallback = picture
    ? classified === 'image' || !classified
      ? 'image/jpeg'
      : ''
    : classified === 'video' || !classified
      ? 'video/mp4'
      : '';
  if (!fallback) return tag;
  const withoutMime = tag.filter((item, index) => index === 0 || !item.toLowerCase().startsWith('m '));
  return [...withoutMime, `m ${fallback}`];
}
