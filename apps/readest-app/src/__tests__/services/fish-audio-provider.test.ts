import { describe, expect, test, vi } from 'vitest';
import { FishAudioProvider } from '@/services/tts/providers/fishAudio';
import { SpeechSynthesisPermanentError } from '@/services/tts/providers/types';

const voicePage = {
  items: [
    { _id: 'voice-1', type: 'tts', title: 'Reader', state: 'trained', languages: ['en'] },
    { _id: 'voice-2', type: 'tts', title: 'Training', state: 'training', languages: ['en'] },
  ],
};

describe('FishAudioProvider', () => {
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
