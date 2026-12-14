/**
 * Narration settings (master plan §5 — Settings → Narration).
 *
 * Global narrator preferences: which provider reads books, which voice, how
 * fast. Persisted to localStorage so both lanes (web dev, Tauri) share the
 * code path. The ElevenLabs key lives here on the web lane; on Tauri it
 * should move to the OS keychain (Tauri keyring plugin is already in the
 * tree) — flagged as a hardening TODO before any public build.
 *
 * Per-book voice override (plan §5) layers on top later; this store is the
 * global default the NarrationController reads at session load.
 */
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { ElevenLabsModelTier } from '@/services/tts/providers/elevenlabs';
import type { FishAudioModel } from '@/services/tts/providers/fishAudio';

export type NarrationProviderId = 'edge' | 'elevenlabs' | 'fish-audio' | 'qwen-local';

export interface NarrationSettingsState {
  provider: NarrationProviderId;
  /** Built-in Edge/system voice id (null = provider default per language). */
  edgeVoiceId: string | null;
  elevenlabsApiKey: string;
  elevenlabsVoiceId: string | null;
  /** Local Qwen3-TTS voice id (A9); null = server default (Vivian). */
  qwenVoiceId: string | null;
  /** Optional loopback server origin; empty = http://127.0.0.1:8737. */
  qwenBaseUrl: string;
  /** flash = low latency (default; click-to-speak wants speed), quality = long listens. */
  elevenlabsTier: ElevenLabsModelTier;
  fishAudioApiKey: string;
  fishAudioVoiceId: string | null;
  fishAudioModel: FishAudioModel;
  /** Playback rate, remembered across sessions (per-book memory comes later). */
  rate: number;

  setProvider(provider: NarrationProviderId): void;
  setEdgeVoiceId(id: string | null): void;
  setElevenlabsApiKey(key: string): void;
  setElevenlabsVoiceId(id: string | null): void;
  setQwenVoiceId(id: string | null): void;
  setQwenBaseUrl(baseUrl: string): void;
  setElevenlabsTier(tier: ElevenLabsModelTier): void;
  setFishAudioApiKey(key: string): void;
  setFishAudioVoiceId(id: string | null): void;
  setFishAudioModel(model: FishAudioModel): void;
  setRate(rate: number): void;
}

export const MIN_NARRATION_RATE = 0.5;
export const MAX_NARRATION_RATE = 3;

/**
 * Persisted-store migrations (exported for regression tests).
 *
 * v0 -> v1: dogfood-era stores defaulted provider to 'edge', which made
 * every voice pick a no-op — move those readers onto the local stack.
 * v1 -> v2 (Fish-first, 2026-12): Fish Audio is the exclusive cloud voice
 * path and the local Qwen/Kokoro stack no longer auto-starts or appears in
 * the primary picker. Readers still parked on 'qwen-local' migrate to
 * 'fish-audio'; the local provider code remains dormant and the controller
 * keeps its Edge emergency fallback.
 */
export const migrateNarrationSettings = (
  persisted: unknown,
  version: number,
): NarrationSettingsState => {
  if (persisted && typeof persisted === 'object') {
    const state = persisted as { provider?: string };
    if (version < 1) state.provider = 'qwen-local';
    if (version < 2 && state.provider === 'qwen-local') state.provider = 'fish-audio';
  }
  return persisted as NarrationSettingsState;
};

export const useNarrationSettings = create<NarrationSettingsState>()(
  persist(
    (set) => ({
      // Fish-first (2026-12 owner decision): Fish Audio is the exclusive
      // cloud voice path and the default narrator. The local Qwen/Kokoro
      // stack no longer auto-starts; Edge remains the emergency fallback
      // when Fish is unkeyed or unreachable.
      provider: 'fish-audio',
      edgeVoiceId: null,
      elevenlabsApiKey: '',
      elevenlabsVoiceId: null,
      qwenVoiceId: null,
      qwenBaseUrl: '',
      elevenlabsTier: 'flash',
      fishAudioApiKey: '',
      fishAudioVoiceId: null,
      fishAudioModel: 's2.1-pro-free',
      rate: 1,

      setProvider: (provider) => set({ provider }),
      setEdgeVoiceId: (edgeVoiceId) => set({ edgeVoiceId }),
      setElevenlabsApiKey: (elevenlabsApiKey) => set({ elevenlabsApiKey }),
      setElevenlabsVoiceId: (elevenlabsVoiceId) => set({ elevenlabsVoiceId }),
      setQwenVoiceId: (qwenVoiceId) => set({ qwenVoiceId }),
      setQwenBaseUrl: (qwenBaseUrl) => set({ qwenBaseUrl }),
      setElevenlabsTier: (elevenlabsTier) => set({ elevenlabsTier }),
      setFishAudioApiKey: (fishAudioApiKey) => set({ fishAudioApiKey }),
      setFishAudioVoiceId: (fishAudioVoiceId) => set({ fishAudioVoiceId }),
      setFishAudioModel: (fishAudioModel) => set({ fishAudioModel }),
      setRate: (rate) =>
        set({ rate: Math.min(MAX_NARRATION_RATE, Math.max(MIN_NARRATION_RATE, rate)) }),
    }),
    {
      name: 'palimpsest-narration-settings',
      version: 2,
      migrate: migrateNarrationSettings,
      storage: createJSONStorage(() => localStorage),
    },
  ),
);
