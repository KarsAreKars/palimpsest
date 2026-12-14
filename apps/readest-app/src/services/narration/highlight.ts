/**
 * Follow-along highlight: map the currently-spoken narration unit to spans
 * in the PDF.js text layer and mark them.
 *
 * The pure core (findSpanRange) is unit-tested; the DOM applier
 * (applyUnitHighlight / clearUnitHighlight) runs in the section document.
 *
 * Matching is normalized-substring: PDF text-layer spans and the unit's
 * original MD text both reduce to lowercase alphanumeric streams, then the
 * unit text is located inside the concatenated span stream and mapped back
 * to a span range. Math-heavy sentences won't fully match (their PDF glyphs
 * are private-font) — a partial prefix match still highlights the prose run.
 */

export interface SpanRange {
  start: number; // index of first span
  end: number; // index of last span, inclusive
}

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * Locate `target` (a unit's original MD text) within the page's span texts.
 * Returns the inclusive span range covering the match, or null.
 */
export const findSpanRange = (spanTexts: string[], target: string): SpanRange | null => {
  const needle = norm(target);
  if (needle.length < 3) return null;

  // Build the concatenated normalized stream with per-span boundaries.
  const boundaries: number[] = []; // stream offset where span i starts
  let stream = '';
  for (const t of spanTexts) {
    boundaries.push(stream.length);
    stream += norm(t);
  }
  const total = stream.length;
  if (total === 0) return null;

  // Try full match, then progressively shorter prefixes (min 12 chars) so
  // trailing math/markup differences don't kill the highlight.
  let hit = stream.indexOf(needle);
  let matchedLen = needle.length;
  if (hit === -1) {
    for (let len = needle.length - 1; len >= 12; len--) {
      hit = stream.indexOf(needle.slice(0, len));
      if (hit !== -1) {
        matchedLen = len;
        break;
      }
    }
  }
  if (hit === -1) return null;

  const matchEnd = hit + matchedLen;
  let start = -1;
  let end = -1;
  for (let i = 0; i < spanTexts.length; i++) {
    const spanStart = boundaries[i]!;
    const spanEnd = i + 1 < spanTexts.length ? boundaries[i + 1]! : total;
    if (start === -1 && spanEnd > hit) start = i;
    if (spanStart < matchEnd) end = i;
    if (spanStart >= matchEnd) break;
  }
  return start === -1 || end === -1 ? null : { start, end };
};

export const HIGHLIGHT_CLASS = 'palimpsest-speaking';

const STYLE_ID = 'palimpsest-narration-style';

const ensureStyle = (doc: Document): void => {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  // A quiet stamp-colored underline instead of a highlighter-yellow block.
  // It adds no layout boxes, so PDF.js absolute-positioned spans do not move.
  style.textContent = `.${HIGHLIGHT_CLASS} { background: linear-gradient(transparent 82%, rgba(140, 59, 34, 0.16) 82%); box-shadow: inset 0 -1px 0 #8C3B22; border-radius: 1px; }`;
  doc.head.appendChild(style);
};

interface HighlightWatch {
  observer: MutationObserver;
  frame: number | null;
}
const watchers = new WeakMap<Document, HighlightWatch>();

export const clearUnitHighlight = (doc: Document): void => {
  doc.querySelectorAll(`.${HIGHLIGHT_CLASS}`).forEach((el) => el.classList.remove(HIGHLIGHT_CLASS));
};

/** Stop re-applying the spoken underline and remove it from this document. */
export const stopUnitHighlightWatch = (doc: Document): void => {
  const existing = watchers.get(doc);
  if (existing?.frame !== null && existing?.frame !== undefined) {
    cancelAnimationFrame(existing.frame);
  }
  existing?.observer.disconnect();
  watchers.delete(doc);
  clearUnitHighlight(doc);
};

/** Apply the spoken underline and keep it alive across zooms and PDF.js
 *  page/text-layer rebuilds. Only child-list changes are observed, so the
 *  class updates made by the highlighter itself cannot cause a loop. */
export const watchUnitHighlight = (doc: Document, unitText: string): void => {
  stopUnitHighlightWatch(doc);
  const state: HighlightWatch = { observer: null as unknown as MutationObserver, frame: null };
  const render = () => {
    state.frame = null;
    // A stop/replacement invalidates this closure even if it was already
    // queued before the observer disconnected.
    if (watchers.get(doc) !== state) return;
    applyUnitHighlight(doc, unitText);
  };
  state.observer = new MutationObserver(() => {
    if (state.frame !== null) return;
    state.frame = requestAnimationFrame(render);
  });
  watchers.set(doc, state);
  render();
  state.observer.observe(doc.documentElement, { childList: true, subtree: true });
};

/**
 * Highlight the spans matching `unitText` inside the section document's
 * text layer. Returns true when something was highlighted.
 */
export const applyUnitHighlight = (doc: Document, unitText: string): boolean => {
  clearUnitHighlight(doc);
  const spans = Array.from(doc.querySelectorAll('.textLayer span')) as HTMLElement[];
  if (spans.length === 0) return false;
  const range = findSpanRange(
    spans.map((s) => s.textContent ?? ''),
    unitText,
  );
  if (!range) return false;
  ensureStyle(doc);
  for (let i = range.start; i <= range.end; i++) {
    spans[i]!.classList.add(HIGHLIGHT_CLASS);
  }
  return true;
};
