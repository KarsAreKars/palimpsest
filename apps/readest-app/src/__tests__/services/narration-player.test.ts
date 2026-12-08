import { describe, expect, it } from 'vitest';
import { NarrationPlayer, type AudioSink } from '@/services/narration/player';
import type {
  SpeechProvider,
  SpeechSynthesisRequest,
  SpeechSynthesisResult,
} from '@/services/tts/providers/types';
import type { NarrationUnit } from '@/services/narration';

class FakeProvider implements SpeechProvider {
  readonly id = 'fake';
  readonly label = 'Fake';
  requests: SpeechSynthesisRequest[] = [];
  failOn = new Set<string>();

  async init() {
    return true;
  }
  async getAllVoices() {
    return [];
  }
  async synthesize(req: SpeechSynthesisRequest): Promise<SpeechSynthesisResult> {
    this.requests.push(req);
    if (this.failOn.has(req.text)) throw new Error('synthesis failed');
    return { audio: new TextEncoder().encode(req.text).buffer as ArrayBuffer, boundaries: [] };
  }
}

class FakeSink implements AudioSink {
  played: string[] = [];
  autoComplete = true;
  private resolveCurrent: (() => void) | null = null;

  play(audio: ArrayBuffer): Promise<void> {
    this.played.push(new TextDecoder().decode(audio));
    return new Promise((resolve) => {
      this.resolveCurrent = resolve;
      if (this.autoComplete) {
        queueMicrotask(() => {
          if (this.resolveCurrent === resolve) {
            this.resolveCurrent = null;
            resolve();
          }
        });
      }
    });
  }
  finishCurrent() {
    this.resolveCurrent?.();
    this.resolveCurrent = null;
  }
  pause() {
    return 0;
  }
  resume() {}
  stop() {
    this.resolveCurrent?.();
    this.resolveCurrent = null;
  }
}

const speakUnit = (unit: number, speak: string): NarrationUnit => ({
  unit,
  md_start: unit * 100,
  md_end: unit * 100 + 50,
  page: unit + 1,
  kind: 'prose',
  speak,
});
const skipUnit = (unit: number): NarrationUnit => ({
  unit,
  md_start: unit * 100,
  md_end: unit * 100 + 50,
  page: unit + 1,
  kind: 'skip',
});

const makePlayer = (units: NarrationUnit[]) => {
  const provider = new FakeProvider();
  const sink = new FakeSink();
  const player = new NarrationPlayer({ provider, sink, voice: 'en-test', prefetchDepth: 2 });
  player.load(units);
  return { player, provider, sink };
};

describe('NarrationPlayer', () => {
  it('plays speakable units in order, transparently skipping silent ones', async () => {
    const units = [
      speakUnit(0, 'First.'),
      skipUnit(1),
      speakUnit(2, 'Second.'),
      speakUnit(3, 'Third.'),
    ];
    const { player, sink } = makePlayer(units);

    await player.playFrom(0);

    expect(sink.played).toEqual(['First.', 'Second.', 'Third.']);
    expect(player.state).toBe('stopped');
  });

  it('emits unit-change with the current unit for page-turn/highlight', async () => {
    const units = [speakUnit(0, 'One.'), speakUnit(1, 'Two.')];
    const { player } = makePlayer(units);
    const seen: number[] = [];
    player.addEventListener('unit-change', (e) => {
      seen.push((e as CustomEvent<{ index: number }>).detail.index);
    });

    await player.playFrom(0);
    expect(seen).toEqual([0, 1]);
  });

  it('skips a unit whose synthesis permanently fails', async () => {
    const units = [speakUnit(0, 'One.'), speakUnit(1, 'Broken.'), speakUnit(2, 'Three.')];
    const { player, provider, sink } = makePlayer(units);
    provider.failOn.add('Broken.');

    await player.playFrom(0);
    expect(sink.played).toEqual(['One.', 'Three.']);
  });

  it('next() and prev() move between speakable units', async () => {
    const units = [speakUnit(0, 'One.'), skipUnit(1), speakUnit(2, 'Two.'), speakUnit(3, 'Three.')];
    const { player, sink } = makePlayer(units);
    sink.autoComplete = false;

    const done = player.playFrom(0);
    await new Promise((r) => setTimeout(r, 0)); // let 'One.' reach the sink
    expect(sink.played).toEqual(['One.']);

    // next() jumps past the silent unit to 'Two.' and streams forward.
    const nextDone = player.next();
    await new Promise((r) => setTimeout(r, 0));
    expect(sink.played).toEqual(['One.', 'Two.']);
    sink.finishCurrent();
    await new Promise((r) => setTimeout(r, 0));
    expect(sink.played).toEqual(['One.', 'Two.', 'Three.']);
    sink.finishCurrent();
    await nextDone;
    await done;

    // prev() from 'Three.' (the current unit at book end) lands on 'Two.',
    // skipping the silent unit in between. Playback then streams forward by
    // design; stop after confirming the landing unit.
    sink.played.length = 0;
    const prevDone = player.prev();
    await new Promise((r) => setTimeout(r, 0));
    expect(sink.played).toEqual(['Two.']);
    player.stop();
    await prevDone;
  });

  it('prefetches upcoming units while one plays', async () => {
    const units = [
      speakUnit(0, 'One.'),
      speakUnit(1, 'Two.'),
      speakUnit(2, 'Three.'),
      speakUnit(3, 'Four.'),
    ];
    const { player, provider } = makePlayer(units);

    await player.playFrom(0);
    // By the end, every unit was synthesized exactly once (cached).
    const texts = provider.requests.map((r) => r.text);
    expect(new Set(texts).size).toBe(4);
    expect(provider.requests.filter((r) => r.text === 'Two.').length).toBe(1);
  });

  it('stop() halts playback immediately', async () => {
    const units = [speakUnit(0, 'One.'), speakUnit(1, 'Two.')];
    const { player, sink } = makePlayer(units);
    const done = player.playFrom(0);
    player.stop();
    await done;
    expect(player.state).toBe('stopped');
    expect(sink.played.length).toBeLessThanOrEqual(1);
  });
});

/** Provider whose syntheses hang until released, recording abort signals. */
class DeferredProvider implements SpeechProvider {
  readonly id = 'deferred';
  readonly label = 'Deferred';
  requests: { req: SpeechSynthesisRequest; signal: AbortSignal; release: () => void }[] = [];

  async init() {
    return true;
  }
  async getAllVoices() {
    return [];
  }
  synthesize(req: SpeechSynthesisRequest, signal: AbortSignal): Promise<SpeechSynthesisResult> {
    return new Promise((resolve, reject) => {
      const entry = {
        req,
        signal,
        release: () =>
          resolve({
            audio: new TextEncoder().encode(req.text).buffer as ArrayBuffer,
            boundaries: [],
          }),
      };
      signal.addEventListener('abort', () => reject(signal.reason));
      this.requests.push(entry);
    });
  }
}

describe('NarrationPlayer — control responsiveness', () => {
  it('pause intent applies SYNCHRONOUSLY, even mid-synthesis, and emits state-change in the same frame', async () => {
    const provider = new DeferredProvider();
    const sink = new FakeSink();
    const player = new NarrationPlayer({ provider, sink, voice: 'v1' });
    player.load([speakUnit(0, 'One.'), speakUnit(1, 'Two.')]);
    const states: string[] = [];
    player.addEventListener('state-change', (e) =>
      states.push((e as CustomEvent<{ state: string }>).detail.state),
    );

    const done = player.playFrom(0);
    expect(player.state).toBe('playing'); // play intent is synchronous too
    expect(states).toEqual(['playing']);

    // Synthesis of 'One.' is still in flight — no awaits since playFrom.
    player.pause();
    // The intent must be visible NOW, not after the awaited synthesis.
    expect(player.state).toBe('paused');
    expect(states).toEqual(['playing', 'paused']);

    // Idempotent: a second pause is a no-op (no duplicate event/sink call).
    player.pause();
    expect(player.state).toBe('paused');
    expect(states).toEqual(['playing', 'paused']);

    // The paused play loop must not speak after the synthesis resolves.
    provider.requests.forEach((r) => r.release());
    await new Promise((r) => setTimeout(r, 0));
    expect(sink.played).toEqual([]);

    player.resume();
    expect(player.state).toBe('playing');
    sink.finishCurrent();
    await done;
  });

  it('setVoice cancels stale in-flight requests and restarts the current unit with the new voice', async () => {
    const provider = new DeferredProvider();
    const sink = new FakeSink();
    const player = new NarrationPlayer({ provider, sink, voice: 'old-voice', prefetchDepth: 1 });
    player.load([speakUnit(0, 'One.'), speakUnit(1, 'Two.')]);

    const done = player.playFrom(0);
    await new Promise((r) => setTimeout(r, 0)); // 'One.' + prefetch in flight
    const stale = [...provider.requests];
    expect(stale.length).toBeGreaterThan(0);
    expect(stale.every((r) => r.req.voice === 'old-voice')).toBe(true);

    player.setVoice('new-voice');
    // Selection applies synchronously; obsolete requests are aborted, not
    // merely ignored.
    expect(player.voice).toBe('new-voice');
    expect(stale.every((r) => r.signal.aborted)).toBe(true);

    await new Promise((r) => setTimeout(r, 0));
    const fresh = provider.requests.filter((r) => r.req.voice === 'new-voice');
    // The CURRENT unit restarted under the new voice (plus next-unit prefetch).
    expect(fresh.map((r) => r.req.text)).toContain('One.');

    fresh.forEach((r) => r.release());
    await new Promise((r) => setTimeout(r, 0));
    expect(sink.played[0]).toBe('One.');
    player.stop();
    await done;
  });

  it('setVoice while stopped only updates the selection — nothing plays', async () => {
    const provider = new DeferredProvider();
    const sink = new FakeSink();
    const player = new NarrationPlayer({ provider, sink, voice: 'old-voice' });
    player.load([speakUnit(0, 'One.')]);

    player.setVoice('new-voice');
    expect(player.voice).toBe('new-voice');
    expect(player.state).toBe('stopped');
    await new Promise((r) => setTimeout(r, 0));
    expect(provider.requests.length).toBe(0);
    expect(sink.played).toEqual([]);
  });

  it('setVoice preserves a paused session: restart synthesizes but does not speak until resume', async () => {
    const provider = new DeferredProvider();
    const sink = new FakeSink();
    const player = new NarrationPlayer({ provider, sink, voice: 'old-voice', prefetchDepth: 0 });
    player.load([speakUnit(0, 'One.')]);

    const done = player.playFrom(0);
    await new Promise((r) => setTimeout(r, 0));
    player.pause();
    player.setVoice('new-voice');
    expect(player.state).toBe('paused');

    await new Promise((r) => setTimeout(r, 0));
    const fresh = provider.requests.filter((r) => r.req.voice === 'new-voice');
    expect(fresh.map((r) => r.req.text)).toEqual(['One.']);
    fresh.forEach((r) => r.release());
    await new Promise((r) => setTimeout(r, 0));
    expect(sink.played).toEqual([]); // paused: synthesized, not spoken

    player.resume();
    await new Promise((r) => setTimeout(r, 0));
    expect(sink.played).toEqual(['One.']);
    sink.finishCurrent();
    await done;
  });

  it('stop() aborts in-flight synthesis so obsolete requests do not keep billing', async () => {
    const provider = new DeferredProvider();
    const sink = new FakeSink();
    const player = new NarrationPlayer({ provider, sink, voice: 'v1' });
    player.load([speakUnit(0, 'One.')]);

    const done = player.playFrom(0);
    await new Promise((r) => setTimeout(r, 0));
    expect(provider.requests.length).toBe(1);
    player.stop();
    expect(provider.requests[0]!.signal.aborted).toBe(true);
    await done;
  });
});
