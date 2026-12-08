import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
  clearFishVoiceCache,
  FishAudioProvider,
  getCachedFishVoices,
} from '@/services/tts/providers/fishAudio';
import { SpeechSynthesisPermanentError } from '@/services/tts/providers/types';

const voicePage = {
  items: [
    { _id: 'voice-1', type: 'tts', title: 'Reader', state: 'trained', languages: ['en'] },
    { _id: 'voice-2', type: 'tts', title: 'Training', state: 'training', languages: ['en'] },
  ],
};

describe('FishAudioProvider', () => {
  beforeEach(() => clearFishVoiceCache());
  test('lists only trained TTS voices', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => voicePage,
    })) as unknown as typeof fetch;
    const provider = new FishAudioProvider({ apiKey: 'test-key', fetchImpl });
    const voices = await provider.getAllVoices();
    expect(voices).toEqual([{ id: 'voice-1', name: 'Reader', lang: 'en' }]);
  });

  test('synthesizes with the selected model, voice, and bearer key', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(12),
    })) as unknown as typeof fetch;
    const provider = new FishAudioProvider({ apiKey: 'test-key', fetchImpl });
    const result = await provider.synthesize(
      { lang: 'en', text: 'Read this.', voice: 'voice-1', pitch: 0 },
      new AbortController().signal,
    );
    expect(result.audio.byteLength).toBe(12);
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(url).toBe('https://api.fish.audio/v1/tts');
    expect(init.headers.Authorization).toBe('Bearer test-key');
    expect(init.headers.model).toBe('s2.1-pro-free');
    expect(JSON.parse(init.body)).toMatchObject({
      text: 'Read this.',
      reference_id: 'voice-1',
      format: 'mp3',
    });
  });

  test('voice library is cached and shared across provider instances (no refetch on a voice switch)', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => voicePage,
    })) as unknown as typeof fetch;

    const first = new FishAudioProvider({ apiKey: 'cache-key', fetchImpl });
    const second = new FishAudioProvider({ apiKey: 'cache-key', fetchImpl });
    // Concurrent callers share one in-flight fetch (2 page requests total).
    const [a, b] = await Promise.all([first.getAllVoices(), second.getAllVoices()]);
    expect(a).toEqual(b);
    expect((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(2);

    // A later session (voice switch, controller reload) is served from cache.
    const third = new FishAudioProvider({ apiKey: 'cache-key', fetchImpl });
    await third.getAllVoices();
    expect((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(2);
    // init() is also free once the library is cached.
    expect(await third.init()).toBe(true);
    expect((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(2);

    // The synchronous peek used by the reader's voice chip never fetches.
    expect(getCachedFishVoices('cache-key')).toEqual(a);
    expect(getCachedFishVoices('other-key')).toBeNull();
  });

  test('a failed voice-list fetch is not cached — the next call retries', async () => {
    let fail = true;
    const fetchImpl = vi.fn(async () => {
      if (fail) return { ok: false, status: 500, json: async () => ({}) };
      return { ok: true, json: async () => voicePage };
    }) as unknown as typeof fetch;
    const provider = new FishAudioProvider({ apiKey: 'retry-key', fetchImpl });
    await expect(provider.getAllVoices()).rejects.toThrow();
    fail = false;
    const voices = await provider.getAllVoices();
    expect(voices).toEqual([{ id: 'voice-1', name: 'Reader', lang: 'en' }]);
  });

  test('setModel hot-swaps the synthesis model without rebuilding the provider', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(4),
    })) as unknown as typeof fetch;
    const provider = new FishAudioProvider({ apiKey: 'test-key', fetchImpl });
    provider.setModel('s3-pro');
    expect(provider.modelId).toBe('s3-pro');
    await provider.synthesize(
      { lang: 'en', text: 'Read this.', voice: 'voice-1', pitch: 0 },
      new AbortController().signal,
    );
    const [, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect((init as unknown as { headers: Record<string, string> }).headers['model']).toBe(
      's3-pro',
    );
  });

  test('payment and authentication failures are permanent', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: false,
      status: 402,
      text: async () => 'insufficient credit',
    })) as unknown as typeof fetch;
    const provider = new FishAudioProvider({ apiKey: 'test-key', fetchImpl });
    await expect(
      provider.synthesize(
        { lang: 'en', text: 'Read this.', voice: 'voice-1', pitch: 0 },
        new AbortController().signal,
      ),
    ).rejects.toBeInstanceOf(SpeechSynthesisPermanentError);
  });
});
