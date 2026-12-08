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

/**
 * Voice-library cache, keyed by API key. The library changes rarely (voices
 * are trained, not edited per session), but every controller load and every
 * settings-form mount used to pay two /model page fetches — and a voice
 * switch used to pay them AGAIN inside the rebuilt controller. Sharing one
 * cache (with in-flight dedup) across provider instances makes a voice
 * switch network-free on the listing side; only the new voice's audio
 * synthesis still hits the network. 10-minute TTL keeps new community
 * voices discoverable within a session.
 */
const VOICE_CACHE_TTL_MS = 10 * 60 * 1000;
interface VoiceCacheEntry {
  at: number;
  voices: TTSVoice[];
  inflight: Promise<TTSVoice[]> | null;
}
const voiceListCache = new Map<string, VoiceCacheEntry>();

/** Synchronous peek at the cached voice library (UI chips/labels). Null when
 * nothing fresh is cached — callers must not fetch on the render path. */
export function getCachedFishVoices(apiKey: string): TTSVoice[] | null {
  const entry = voiceListCache.get(apiKey);
  if (!entry || Date.now() - entry.at > VOICE_CACHE_TTL_MS) return null;
  return entry.voices;
}

/** Test hook / key-rotation hygiene: drop cached libraries. */
export function clearFishVoiceCache(apiKey?: string): void {
  if (apiKey === undefined) voiceListCache.clear();
  else voiceListCache.delete(apiKey);
}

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

  /**
   * Hot-swap the synthesis model without rebuilding the provider (the model
   * rides a per-request header, so nothing else is baked in). Callers own
   * invalidating any audio cached under the old model.
   */
  setModel(model: FishAudioModel): void {
    this.#model = model;
  }

  #headers(): HeadersInit {
    return { Authorization: `Bearer ${this.#apiKey}` };
  }

  async init(): Promise<boolean> {
    // A fresh cached voice list already proves the key works — skip the probe.
    if (getCachedFishVoices(this.#apiKey)) return true;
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
    const cached = voiceListCache.get(this.#apiKey);
    if (cached) {
      if (cached.inflight) return cached.inflight; // dedup concurrent callers
      if (Date.now() - cached.at <= VOICE_CACHE_TTL_MS) return cached.voices;
    }
    const entry: VoiceCacheEntry = {
      at: cached?.at ?? 0,
      voices: cached?.voices ?? [],
      inflight: null,
    };
    entry.inflight = this.#fetchVoices().finally(() => {
      entry.inflight = null;
    });
    voiceListCache.set(this.#apiKey, entry);
    return entry.inflight;
  }

  async #fetchVoices(): Promise<TTSVoice[]> {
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
    const deduped = [...new Map(voices.map((voice) => [voice.id, voice])).values()];
    const entry = voiceListCache.get(this.#apiKey);
    if (entry) {
      entry.voices = deduped;
      entry.at = Date.now();
    }
    return deduped;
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
