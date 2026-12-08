/**
 * Fish Audio narration provider.
 *
 * Fish Audio exposes voice models through `/model` and synthesis through
 * `/v1/tts`. The free s2.1-pro-free model is the default so a valid key works
 * without prepaid API credit; paid models can be selected explicitly.
 */
import type { TTSVoice } from '../types';
import type { SpeechProvider, SpeechSynthesisRequest, SpeechSynthesisResult } from './types';
import { SpeechSynthesisPermanentError } from './types';

export const FISH_AUDIO_MODELS = ['s2.1-pro-free', 's2.1-pro', 's2-pro', 's3-pro'] as const;
export type FishAudioModel = (typeof FISH_AUDIO_MODELS)[number];

const API_BASE = 'https://api.fish.audio';

interface FishModel {
  _id: string;
  type: 'svc' | 'tts';
  title: string;
  state: 'created' | 'training' | 'trained' | 'failed';
  languages?: string[];
}

export class FishAudioProvider implements SpeechProvider {
  readonly id = 'fish-audio';
  readonly label = 'Fish Audio';
  readonly cacheable = true;

  #apiKey: string;
  #model: FishAudioModel;
  #fetch: typeof fetch;

  constructor(opts: { apiKey: string; model?: FishAudioModel; fetchImpl?: typeof fetch }) {
    if (!opts.apiKey) throw new Error('Fish Audio API key required');
    this.#apiKey = opts.apiKey;
    this.#model = opts.model ?? 's2.1-pro-free';
    this.#fetch = opts.fetchImpl ?? fetch;
  }

  get modelId(): FishAudioModel {
    return this.#model;
  }

  #headers(): HeadersInit {
    return { Authorization: `Bearer ${this.#apiKey}` };
  }

  async init(): Promise<boolean> {
    try {
      const res = await this.#fetch(`${API_BASE}/model?page_size=1&page_number=1`, {
        headers: this.#headers(),
        signal: AbortSignal.timeout(8000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async getAllVoices(): Promise<TTSVoice[]> {
    const pages = await Promise.all(
      [1, 2].map(async (pageNumber) => {
        const res = await this.#fetch(
          `${API_BASE}/model?page_size=100&page_number=${pageNumber}&sort_by=score`,
          { headers: this.#headers() },
        );
        if (!res.ok) throw new Error(`Fish Audio voice list failed (${res.status})`);
        const json = (await res.json()) as { items?: FishModel[] };
        return json.items ?? [];
      }),
    );
    const voices = pages
      .flat()
      .filter((v) => v.type === 'tts' && v.state === 'trained')
      .map((v) => ({
        id: v._id,
        name: v.title,
        // Fish voices may be multilingual; retain the first language for the
        // book-language preference while leaving the full library available.
        lang: v.languages?.[0] || 'en',
      }));
    return [...new Map(voices.map((voice) => [voice.id, voice])).values()];
  }

  async synthesize(
    req: SpeechSynthesisRequest,
    signal: AbortSignal,
  ): Promise<SpeechSynthesisResult> {
    const res = await this.#fetch(`${API_BASE}/v1/tts`, {
      method: 'POST',
      headers: {
        ...this.#headers(),
        'Content-Type': 'application/json',
        model: this.#model,
      },
      body: JSON.stringify({
        text: req.text,
        reference_id: req.voice,
        format: 'mp3',
        mp3_bitrate: 128,
        latency: 'balanced',
        normalize: true,
      }),
      signal,
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      if ([400, 401, 402, 403, 404].includes(res.status)) {
        throw new SpeechSynthesisPermanentError(
          `Fish Audio rejected the request (${res.status}): ${detail}`,
        );
      }
      throw new Error(`Fish Audio synthesis failed (${res.status}): ${detail}`);
    }
    return { audio: await res.arrayBuffer(), boundaries: [] };
  }
}
