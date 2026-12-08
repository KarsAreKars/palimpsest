/**
 * desk-streaming-flush — UI_SNAPPINESS §2.12: professor token deltas are
 * coalesced into ONE React update per animation frame (the markdown/KaTeX
 * pipeline re-parses per frame, not per token), while the synchronous
 * partialRef guarantees no token is ever lost on done / error /
 * partial-commit. Deterministic: rAF is a manual queue, no wall clock.
 */
import { describe, expect, test, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import {
  useDeskStreaming,
  type DeskStreaming,
} from '@/app/reader/components/desk/useDeskStreaming';
import { useWorkbenchChatStore } from '@/app/reader/components/notebook/workbenchChat';
import type { WorkbenchTurnCallbacks } from '@/services/professor/workbenchSession';

// ── Manual animation-frame queue: the ONLY clock these tests use ──────────
let rafQueue = new Map<number, FrameRequestCallback>();
let rafSeq = 0;
const flushFrames = () => {
  const pending = [...rafQueue.values()];
  rafQueue = new Map();
  pending.forEach((cb) => cb(performance.now()));
};

// Capture the streaming callbacks the hook hands to the session layer.
let turnCb: WorkbenchTurnCallbacks | null = null;

vi.mock('@/services/professor/workbenchSession', () => ({
  startWorkbenchSession: vi.fn(() => Promise.resolve()),
  sendWorkbenchTurn: vi.fn((opts: { cb: WorkbenchTurnCallbacks }) => {
    turnCb = opts.cb;
    return Promise.resolve();
  }),
}));

vi.mock('@/services/professor/bridge', () => ({
  WORKBENCH_BRIDGE_EVENT: 'palimpsest-workbench-bridge',
  consumeWorkbenchBridge: () => null,
}));

vi.mock('@/services/professor/mathCheck', () => ({
  checkDerivation: vi.fn(async () => ({ steps: [], unavailable: true })),
}));

// The probe records every partial the hook has ever rendered — the exact
// count of visible streaming updates.
let hook: DeskStreaming | null = null;
let partialRenders: string[] = [];
const Probe: React.FC = () => {
  const h = useDeskStreaming('book-1', { stopVoice: () => {} });
  hook = h;
  partialRenders.push(h.partial);
  return React.createElement('output', null, `${h.phase}|${h.partial}`);
};

const mount = () => {
  const utils = render(React.createElement(Probe));
  expect(hook).not.toBeNull();
  return utils;
};

/** sendTurn's respond() awaits the silent-check race — flush microtasks. */
const send = async (text: string) => {
  await act(async () => {
    hook!.sendTurn(text);
    await new Promise((r) => setTimeout(r, 0));
  });
  expect(turnCb).not.toBeNull();
};

beforeEach(() => {
  rafQueue = new Map();
  rafSeq = 0;
  turnCb = null;
  hook = null;
  partialRenders = [];
  useWorkbenchChatStore.setState({ blocks: {}, checks: {} });
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    const id = ++rafSeq;
    rafQueue.set(id, cb);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    rafQueue.delete(id);
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const blocks = () => useWorkbenchChatStore.getState().blocks['book-1'] ?? [];

describe('token batching — one render per animation frame (§2.12)', () => {
  test('many tokens, zero renders until the frame flushes — then exactly one', async () => {
    mount();
    await send('hello professor');
    expect(hook!.phase).toBe('awaiting');

    act(() => {
      turnCb!.onToken('Fou');
      turnCb!.onToken('rier');
      turnCb!.onToken(' series');
    });
    // Nothing rendered yet: the deltas sit in the ref, one frame is armed.
    expect(rafQueue.size).toBe(1);
    expect(hook!.partial).toBe('');
    expect(hook!.phase).toBe('awaiting');
    expect(partialRenders.every((p) => p === '')).toBe(true);

    act(() => flushFrames());
    expect(hook!.partial).toBe('Fourier series');
    expect(hook!.phase).toBe('streaming');
    // The three tokens produced exactly ONE visible update.
    expect(partialRenders.filter((p) => p !== '')).toEqual(['Fourier series']);
  });

  test('each frame flushes the accumulated tail; a quiet frame is a no-op', async () => {
    mount();
    await send('go');
    act(() => {
      turnCb!.onToken('a');
    });
    act(() => flushFrames());
    expect(hook!.partial).toBe('a');

    act(() => {
      turnCb!.onToken('b');
      turnCb!.onToken('c');
      turnCb!.onToken('d');
    });
    expect(rafQueue.size).toBe(1); // still one armed frame, not three
    act(() => flushFrames());
    expect(hook!.partial).toBe('abcd');

    const renders = partialRenders.length;
    act(() => flushFrames()); // empty queue — nothing happens
    expect(partialRenders.length).toBe(renders);
  });
});

describe('no token loss at the boundaries (§2.12)', () => {
  test('onDone commits the provider full text and cancels the armed frame', async () => {
    mount();
    await send('derive it');
    act(() => {
      turnCb!.onToken('unflushed ');
      turnCb!.onToken('tail');
    });
    expect(rafQueue.size).toBe(1);
    act(() => {
      turnCb!.onDone('unflushed tail');
    });
    expect(rafQueue.size).toBe(0); // the stale frame was cancelled
    expect(hook!.phase).toBe('idle');
    expect(hook!.partial).toBe('');
    const prof = blocks().filter((b) => b.author === 'professor');
    expect(prof).toHaveLength(1);
    expect(prof[0]!.content).toBe('unflushed tail');
    // A late flush must not resurrect the old stream.
    act(() => flushFrames());
    expect(hook!.partial).toBe('');
    expect(hook!.phase).toBe('idle');
  });

  test('abort/partial-commit: a new turn commits every ref token, flushed or not', async () => {
    mount();
    await send('first question');
    const firstCb = turnCb!;
    act(() => {
      firstCb.onToken('half a ');
      firstCb.onToken('thought');
    });
    // The student speaks before any frame flushed — nothing is lost.
    await send('second question');
    expect(rafQueue.size).toBe(0); // commitPartialIfAny cancelled the frame
    const seq = blocks().map((b) => `${b.author}:${b.content}`);
    expect(seq).toEqual([
      'user:first question',
      'professor:half a thought',
      'user:second question',
    ]);
    expect(hook!.partial).toBe(''); // new stream starts empty
    act(() => flushFrames());
    expect(hook!.partial).toBe('');
  });

  test('onError commits the honest partial from the ref and cancels the frame', async () => {
    mount();
    await send('try this');
    act(() => {
      turnCb!.onToken('what he man');
      turnCb!.onToken('aged');
    });
    act(() => {
      turnCb!.onError('provider exploded', 'unknown');
    });
    expect(rafQueue.size).toBe(0);
    expect(hook!.phase).toBe('idle');
    expect(hook!.error?.kind).toBe('unknown');
    const prof = blocks().filter((b) => b.author === 'professor');
    expect(prof).toHaveLength(1);
    expect(prof[0]!.content).toBe('what he managed');
  });

  test('a superseded generation never repaints: old tokens are ignored after a new turn', async () => {
    mount();
    await send('one');
    const staleCb = turnCb!;
    await send('two'); // aborts stream one, arms stream two
    act(() => {
      staleCb.onToken('ghost');
    });
    expect(rafQueue.size).toBe(0); // gen guard: no frame armed
    act(() => flushFrames());
    expect(hook!.partial).toBe('');
    expect(blocks().some((b) => b.content.includes('ghost'))).toBe(false);
  });
});
