/**
 * Page-anchored retrieval for the reader's side chat.
 *
 * This is deliberately lexical and local: hpub already supplies trustworthy
 * page spans, so a small relevance ranker is more useful (and more private)
 * than sending the book through a generic embedding service.
 */
import type { HpubManifest } from '@/services/narration/script';

export interface BookPassage {
  page: number;
  text: string;
}

const tokens = (text: string): string[] => text.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

const clipAtToken = (text: string, queryTokens: string[], max = 1800): string => {
  const clean = text.trim();
  if (clean.length <= max) return clean;
  const lower = clean.toLocaleLowerCase();
  const hits = queryTokens.map((token) => lower.indexOf(token)).filter((index) => index >= 0);
  const center = hits.length ? Math.min(...hits) : 0;
  const start = Math.max(0, center - Math.floor(max * 0.3));
  const end = Math.min(clean.length, start + max);
  return `${start > 0 ? '…' : ''}${clean.slice(start, end).trim()}${end < clean.length ? '…' : ''}`;
};

/** Rank pages by query-term coverage, with the visible page as fallback and
 *  a weak tie-breaker—not a relevance override. */
export function retrieveBookPassages(
  md: string,
  manifest: HpubManifest,
  query: string,
  currentPage: number,
  limit = 4,
): BookPassage[] {
  const queryTokens = [...new Set(tokens(query).filter((token) => token.length > 1))];
  const phrase = query.trim().toLocaleLowerCase();
  const ranked = manifest.alignment
    .filter((a) => a.md_char_start !== null && a.md_char_end !== null)
    .map((a) => {
      const text = md.slice(a.md_char_start!, a.md_char_end!);
      const lower = text.toLocaleLowerCase();
      let score = 0;
      for (const token of queryTokens) {
        const count = lower.split(token).length - 1;
        if (count > 0) score += 1 + Math.log(count);
      }
      if (phrase.length > 12 && lower.includes(phrase)) score += 8;
      if (a.page === currentPage) score += 0.25;
      return { page: a.page, text, score };
    })
    .filter((entry) => entry.text.trim().length > 0)
    .sort((a, b) => b.score - a.score || a.page - b.page);

  const relevant = ranked.filter((entry) => entry.score >= 1).slice(0, limit);
  if (relevant.length === 0) {
    const visible = ranked.find((entry) => entry.page === currentPage) ?? ranked[0];
    if (visible) relevant.push(visible);
  }
  return relevant.map((entry) => ({
    page: entry.page,
    text: clipAtToken(entry.text, queryTokens),
  }));
}

export interface BookChatSegment {
  kind: 'text' | 'math';
  text: string;
  display?: boolean;
}

/** Normalize common professor LaTeX spellings, including the legacy
 *  `(\\epsilon)` / `(1-\\delta)` forms emitted by early side-chat replies. */
export function normalizeBookChatMath(text: string): string {
  return text
    .replace(/\\\(([\s\S]*?)\\\)/g, '$$$1$')
    .replace(/\\\[([\s\S]*?)\\\]/g, '$$$$$1$$$$')
    .replace(/\(([^()\n]*\\[a-zA-Z]+[^()\n]*)\)/g, '$$$1$');
}

/** Split a response into markdown and math so KaTeX never has to be
 *  interpreted by the markdown plugin. Unmatched delimiters remain prose. */
export function segmentBookChatText(input: string): BookChatSegment[] {
  const text = normalizeBookChatMath(input);
  const segments: BookChatSegment[] = [];
  const math = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
  let cursor = 0;
  for (const match of text.matchAll(math)) {
    const index = match.index ?? 0;
    if (index > cursor) segments.push({ kind: 'text', text: text.slice(cursor, index) });
    const display = match[1] !== undefined;
    segments.push({
      kind: 'math',
      text: (display ? match[1]! : match[2]!).trim(),
      display,
    });
    cursor = index + match[0].length;
  }
  if (cursor < text.length) segments.push({ kind: 'text', text: text.slice(cursor) });
  return segments.filter((segment) => segment.kind === 'math' || segment.text.trim().length > 0);
}

/** Full system prompt addition. Only these retrieved pages may be cited as
 *  book evidence; world knowledge must be identified as such. */
export function buildBookChatContext(passages: BookPassage[]): string {
  const evidence = passages
    .map((passage) => `\n[PAGE ${passage.page}]\n${passage.text}`)
    .join('\n');
  return `

BOOK CHAT MODE — a silent, text-only conversation beside the book. Answer the reader's question directly and completely, in a form meant to be read. Write ALL mathematics in LaTeX with explicit delimiters: inline $...$ for variables and short expressions, display $$...$$ for equations. Never put LaTeX in plain parentheses such as (\\epsilon)—write $\\epsilon$. Do not speak this answer aloud and do not draw on the page or emit ink annotations. Use the retrieved passages below as the book evidence for this turn. Cite book claims inline with their page number, like (p. 42). Never invent a page citation. If the passages do not answer the question, say what is missing; general knowledge beyond the book must be identified as such. Keep the conversation natural—no quizzes, study plans, review offers, or teaching ceremonies unless the reader explicitly asks.

RETRIEVED PASSAGES:${evidence}`;
}
