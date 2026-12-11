import { describe, expect, it } from 'vitest';
import { classifyMediaUrl } from './media';
import { renderFormat } from './markup';
import { parseOgPreviewHtmlRegex } from './og-preview';
import { safeHttpUrl } from './safe-url';
import { parseYouTubeUrl, youtubeEmbedSrc } from './youtube';

/** Same shape as the Dec 2026 note-embed bug: a script URL with an https player in the comment. */
const YOUTUBE_TOKEN = 'javascript:void(0)//https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const TWITCH_TOKEN = 'javascript:void(0)//https://player.twitch.tv/abc';

describe('safeHttpUrl', () => {
  it('accepts only a whole http(s) URL', () => {
    expect(safeHttpUrl('https://example.com/a')).toBe('https://example.com/a');
    expect(safeHttpUrl(YOUTUBE_TOKEN)).toBeNull();
    expect(safeHttpUrl(TWITCH_TOKEN)).toBeNull();
    expect(safeHttpUrl('java\tscript:void(0)')).toBeNull();
    expect(safeHttpUrl('data:text/html,hi')).toBeNull();
  });

  it('does not classify or embed the script token as media', () => {
    expect(classifyMediaUrl(YOUTUBE_TOKEN)).toBeNull();
    expect(classifyMediaUrl(TWITCH_TOKEN)).toBeNull();
    expect(parseYouTubeUrl(YOUTUBE_TOKEN)).toBeNull();
    expect(parseYouTubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).not.toBeNull();
    const embed = youtubeEmbedSrc(parseYouTubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')!);
    expect(embed).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect(embed).not.toContain('javascript:');
  });

  it('keeps a rendered note from turning the token into a script href or iframe', async () => {
    const html = await renderFormat('plaintext', `gm ${TWITCH_TOKEN}`);
    expect(html).not.toMatch(/href\s*=\s*["']\s*javascript:/i);
    expect(html).not.toMatch(/src\s*=\s*["']\s*javascript:/i);
    expect(html).not.toContain('<iframe');
    expect(html).not.toContain('<script');
  });

  it('drops a javascript: href out of an Open Graph card', () => {
    const html = `
<div class="og-preview-card">
  <div class="og-preview-title">
    <a href="${TWITCH_TOKEN}"><b>Title</b></a>
  </div>
</div>`;
    expect(parseOgPreviewHtmlRegex(html, 'https://example.com/article')?.url).toBe(
      'https://example.com/article'
    );
  });
});
