import { describe, expect, it } from 'vitest';
import { KIND } from './constants';
import {
  ensureMediaImetaMime,
  isPictureComposeKind,
  isVideoComposeKind,
  mediaLivesOnlyInImeta
} from './compose-media-kind';

describe('compose media kinds', () => {
  it('treats picture as imeta media and not video', () => {
    expect(mediaLivesOnlyInImeta(KIND.PICTURE)).toBe(true);
    expect(isPictureComposeKind(KIND.PICTURE)).toBe(true);
    expect(isVideoComposeKind(KIND.PICTURE)).toBe(false);
  });

  it('treats NIP-71 video kinds as video compose kinds', () => {
    for (const kind of [KIND.VIDEO, KIND.SHORT_VIDEO, 34235, 34236]) {
      expect(mediaLivesOnlyInImeta(kind)).toBe(true);
      expect(isVideoComposeKind(kind)).toBe(true);
      expect(isPictureComposeKind(kind)).toBe(false);
    }
  });

  it('fills a missing picture MIME from the image kind', () => {
    expect(
      ensureMediaImetaMime(KIND.PICTURE, ['imeta', 'url https://cdn.example/photo.jpg'])
    ).toContain('m image/jpeg');
  });

  it('fills a missing video MIME from the video kind', () => {
    expect(
      ensureMediaImetaMime(KIND.VIDEO, ['imeta', 'url https://cdn.example/clip.mp4'])
    ).toContain('m video/mp4');
  });
});
