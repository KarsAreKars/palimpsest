/**
 * Fish-first narration defaults (owner decision, 2026-12): Fish Audio is the
 * exclusive cloud voice path and the default narrator; the local Qwen/Kokoro
 * stack no longer auto-starts and is out of the primary picker. These tests
 * pin the default and the persisted-store migration so a refactor can't
 * quietly re-default readers onto the local stack.
 */
import { describe, expect, it } from 'vitest';
import { migrateNarrationSettings, useNarrationSettings } from '@/services/narration/settings';

describe('narration settings — Fish-first defaults', () => {
  it('defaults to the Fish Audio provider with the free s2.1 model', () => {
    const state = useNarrationSettings.getState();
    expect(state.provider).toBe('fish-audio');
    expect(state.fishAudioModel).toBe('s2.1-pro-free');
    // No key is ever baked into code — the user brings their own.
    expect(state.fishAudioApiKey).toBe('');
  });

  it('migrates v1 stores parked on qwen-local to fish-audio', () => {
    const migrated = migrateNarrationSettings({ provider: 'qwen-local', rate: 1.5 }, 1);
    expect(migrated.provider).toBe('fish-audio');
    expect(migrated.rate).toBe(1.5); // unrelated prefs survive
  });

  it('migrates dogfood-era v0 stores (edge default) straight to fish-audio', () => {
    const migrated = migrateNarrationSettings({ provider: 'edge' }, 0);
    expect(migrated.provider).toBe('fish-audio');
  });

  it('leaves explicit non-local providers untouched on migration', () => {
    expect(migrateNarrationSettings({ provider: 'elevenlabs' }, 1).provider).toBe('elevenlabs');
    expect(migrateNarrationSettings({ provider: 'fish-audio' }, 1).provider).toBe('fish-audio');
  });

  it('tolerates a malformed persisted payload', () => {
    expect(() => migrateNarrationSettings(null, 1)).not.toThrow();
    expect(() => migrateNarrationSettings('junk', 1)).not.toThrow();
  });
});
