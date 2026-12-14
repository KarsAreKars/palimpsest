import { describe, expect, test } from 'vitest';
import {
  buildBookChatContext,
  normalizeBookChatMath,
  retrieveBookPassages,
} from '@/services/professor/bookChat';
import type { HpubManifest } from '@/services/narration/script';

const pages = [
  'An unrelated introduction to the volume.',
  'Attention uses queries, keys, and values to compute a weighted sum.',
  'The derivative measures instantaneous change.',
  'Scaled dot-product attention divides query-key scores by the square root of dimension.',
];
const md = pages.join('\n');
let offset = 0;
const manifest: HpubManifest = {
  format: 'hpub',
  page_count: pages.length,
  alignment: pages.map((text, index) => {
    const start = offset;
    offset += text.length + 1;
    return { page: index + 1, md_char_start: start, md_char_end: start + text.length };
  }),
};

describe('book chat math normalization', () => {
  test('converts legacy parenthesized LaTeX to inline delimiters', () => {
    expect(normalizeBookChatMath('Given accuracy (\\epsilon) and confidence (1-\\delta).')).toBe(
      'Given accuracy $\\epsilon$ and confidence $1-\\delta$.',
    );
  });

  test('preserves display and inline delimiters with surrounding prose', () => {
    const text = 'Before $$\\frac{d}{dx}x^2=2x$$ middle $\\alpha$ after';
    expect(normalizeBookChatMath(text)).toBe(text);
  });

  test('does not rewrite parentheses inside valid math spans', () => {
    const display = 'The bound is $$\n(1-\\varepsilon)^m \\leq e^{-\\varepsilon m}.\n$$';
    const inline = 'The bound is $(1-\\varepsilon)^m$ here.';
    expect(normalizeBookChatMath(display)).toBe(display);
    expect(normalizeBookChatMath(inline)).toBe(inline);
  });

  test('repairs a single opening delimiter with a double closing delimiter', () => {
    expect(normalizeBookChatMath('Accuracy $\\epsilon$$.')).toBe('Accuracy $\\epsilon$.');
  });

  test('page citations stay prose', () => {
    expect(normalizeBookChatMath('The definition is on page 6 (p. 6).')).toBe(
      'The definition is on page 6 (p. 6).',
    );
  });
});

describe('book chat retrieval', () => {
  test('retrieves relevant pages beyond the visible page', () => {
    const passages = retrieveBookPassages(md, manifest, 'How does scaled attention work?', 3);
    expect(passages[0]?.page).toBe(4);
    expect(passages.some((passage) => passage.page === 2)).toBe(true);
  });

  test('falls back to the visible page when nothing matches', () => {
    const passages = retrieveBookPassages(md, manifest, 'zebra orchestra', 2);
    expect(passages).toHaveLength(1);
    expect(passages[0]?.page).toBe(2);
  });

  test('context carries page labels and forbids invented citations', () => {
    const context = buildBookChatContext([{ page: 4, text: 'Book evidence.' }]);
    expect(context).toContain('[PAGE 4]');
    expect(context).toContain('Book evidence.');
    expect(context).toContain('Never invent a page citation');
    expect(context).toContain('text-only');
    expect(context).toContain('Never answer with raw LaTeX source');
  });
});
