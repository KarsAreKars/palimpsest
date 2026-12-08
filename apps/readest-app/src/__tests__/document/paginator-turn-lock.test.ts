// Deterministic harness probe for docs/review/UI_SNAPPINESS.md §2.2 — the
// paginator's post-turn lock must COALESCE rapid input (remember at most one
// queued turn and replay it on unlock) instead of dropping it, and the
// post-turn settle wait is one frame, not a flat 100ms dead zone.
//
// Strategy: drive a real <foliate-paginator> element with no sections loaded
// so a "turn" reduces to the lock lifecycle in #turnPage (scrollNext reports
// "go", the section hop is a no-op, then the settle wait runs). With
// requestAnimationFrame stubbed away the one-frame settle wait takes its
// setTimeout(0) fallback, making the whole pipeline deterministic under fake
// timers. Pre-fix behavior (dropped input, flat wait(100)) fails every test
// below: the settle never completes at virtual t=0 and only one settle wait
// is ever scheduled for a tap burst.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverStub;

import { Paginator } from 'foliate-js/paginator.js';

// A paginator with no book open: turns exercise the real lock/settle/replay
// control flow without needing layout, iframes, or rendered views.
const createIdlePaginator = () => {
  const el = new Paginator();
  el.sections = [];
  return el;
};

const zeroDelayWaits = (spy: ReturnType<typeof vi.spyOn>) =>
  spy.mock.calls.filter((call: unknown[]) => call[1] === 0);

describe('page-turn lock input coalescing (UI_SNAPPINESS §2.2)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // Force the settle wait onto its deterministic setTimeout(0) fallback.
    vi.stubGlobal('requestAnimationFrame', undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('releases the lock one frame after the turn settles, not after a flat 100ms', async () => {
    const el = createIdlePaginator();
    let settled = false;
    void el.next().then(() => {
      settled = true;
    });

    await vi.advanceTimersByTimeAsync(0);
    // Pre-fix this was still locked behind wait(100) at virtual t=0.
    expect(settled).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('coalesces a rapid second tap into one replayed turn instead of dropping it', async () => {
    const el = createIdlePaginator();
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');

    const first = el.next();
    void el.next(); // lands inside the first turn's lock

    await vi.advanceTimersByTimeAsync(0);

    // The coalesced turn replays inside the first tap's promise: two turn
    // cycles run (two one-frame settle waits) and both complete immediately.
    // Pre-fix the second tap was discarded — one settle wait, 100ms long.
    expect(zeroDelayWaits(setTimeoutSpy)).toHaveLength(2);
    // The replay's own settle wait was scheduled mid-tick; let it fire.
    await vi.advanceTimersByTimeAsync(1);
    await first;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('never queues more than one turn, however fast the input burst', async () => {
    const el = createIdlePaginator();
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');

    for (let i = 0; i < 6; i++) void el.next();
    await vi.advanceTimersByTimeAsync(50);

    // First turn + exactly one coalesced replay — the queue cannot grow.
    expect(zeroDelayWaits(setTimeoutSpy)).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a tap landing after the lock releases starts a fresh turn (no stale queue)', async () => {
    const el = createIdlePaginator();
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');

    const first = el.next();
    await vi.advanceTimersByTimeAsync(0);
    await first;
    expect(zeroDelayWaits(setTimeoutSpy)).toHaveLength(1);

    const second = el.next();
    await vi.advanceTimersByTimeAsync(0);
    await second;
    expect(zeroDelayWaits(setTimeoutSpy)).toHaveLength(2);
  });
});
