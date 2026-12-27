import { describe, expect, it } from 'vitest';
import { groupPreparedLines, prepareLine, prepareLines, tokenizeInline } from './plaintext-markup';

describe('plaintext-markup', () => {
  it('classifies greentext and quotes', () => {
    expect(prepareLine('>greentext')).toEqual({
      kind: 'greentext',
      prefix: '>',
      body: 'greentext'
    });
    expect(prepareLine('> quoted')).toEqual({
      kind: 'quote',
      prefix: '',
      body: 'quoted'
    });
    // Bare `>` (trailing space stripped) is an empty quote, not a lone chevron.
    expect(prepareLine('>')).toEqual({ kind: 'quote', prefix: '', body: '' });
    expect(prepareLine('> ')).toEqual({ kind: 'quote', prefix: '', body: '' });
  });

  it('normalizes list markers', () => {
    expect(prepareLine('- item').prefix).toBe('• ');
    expect(prepareLine('2. item')).toEqual({
      kind: 'normal',
      prefix: '2. ',
      body: 'item'
    });
  });

  it('tokenizes single-marker emphasis', () => {
    expect(tokenizeInline('say *bold* and _italic_')).toEqual([
      { type: 'text', value: 'say ' },
      { type: 'bold', value: 'bold' },
      { type: 'text', value: ' and ' },
      { type: 'italic', value: 'italic' }
    ]);
  });

  it('splits lines', () => {
    expect(prepareLines('a\nb').map((l) => l.body)).toEqual(['a', 'b']);
  });

  it('groups consecutive quote lines and splits on a blank line', () => {
    const grouped = groupPreparedLines(
      prepareLines('Cry me a river.\n\n> one\n> two\n\n> three\n> four')
    );
    expect(grouped.map((b) => b.kind)).toEqual(['line', 'line', 'quote', 'line', 'quote']);
    expect(grouped[2]).toMatchObject({
      kind: 'quote',
      lines: [{ body: 'one' }, { body: 'two' }]
    });
    expect(grouped[4]).toMatchObject({
      kind: 'quote',
      lines: [{ body: 'three' }, { body: 'four' }]
    });
  });

  it('keeps greentext out of quote groups', () => {
    const grouped = groupPreparedLines(prepareLines('> one\n>greentext\n> two'));
    expect(grouped.map((b) => b.kind)).toEqual(['quote', 'line', 'quote']);
  });
});
