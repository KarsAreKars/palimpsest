// Regression tests for docs/review/UI_SNAPPINESS.md §2.3 — the page-turn
// motion budget. A page turn is the app's highest-frequency interaction, so
// push/slide turns must settle in 200ms and the "authored" curl in 300ms
// (down from 300ms/450ms). E-ink and reduced-motion readers never reach
// these durations at all: without the `animated` attribute (or with `eink`)
// the paginator snaps instantly, so shortening them cannot regress those
// paths.
import { describe, expect, it } from 'vitest';

import { PAGE_TURN_MS, PAGE_CURL_MS, injectViewTransitionStyles } from 'foliate-js/paginator.js';

describe('page-turn motion budget (UI_SNAPPINESS §2.3)', () => {
  it('targets 200ms for push/slide turns', () => {
    expect(PAGE_TURN_MS).toBe(200);
  });

  it('targets 300ms for curl turns', () => {
    expect(PAGE_CURL_MS).toBe(300);
  });

  it('injects view-transition CSS that uses the shared motion targets', () => {
    injectViewTransitionStyles();
    const css = document.getElementById('foliate-view-transition-styles')?.textContent ?? '';
    expect(css).not.toBe('');

    // Slide (push) turns keep the ease-out curve but settle in PAGE_TURN_MS.
    expect(css).toContain(
      `foliate-turn-slide-out-left ${PAGE_TURN_MS}ms cubic-bezier(0.25, 0.46, 0.45, 0.94)`,
    );
    expect(css).toContain(
      `foliate-turn-slide-in-left ${PAGE_TURN_MS}ms cubic-bezier(0.25, 0.46, 0.45, 0.94)`,
    );

    // Both curl variants (eat-right and eat-left) use PAGE_CURL_MS.
    expect(css.match(new RegExp(`foliate-turn-curl-fold ${PAGE_CURL_MS}ms`, 'g'))).toHaveLength(2);

    // No stale pre-fix durations remain in the injected stylesheet.
    expect(css).not.toContain('450ms');
    expect(css).not.toContain('300ms cubic-bezier(0.25, 0.46, 0.45, 0.94)');
  });

  it('injects the stylesheet only once', () => {
    injectViewTransitionStyles();
    injectViewTransitionStyles();
    expect(document.querySelectorAll('#foliate-view-transition-styles')).toHaveLength(1);
  });
});
