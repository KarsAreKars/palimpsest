// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadShortcuts } from '@/helpers/shortcuts';

describe('narration Shift+Arrow ownership migration', () => {
  beforeEach(() => {
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      clear: () => values.clear(),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('removes legacy page/history bindings from persisted custom shortcuts', () => {
    localStorage.setItem(
      'customShortcuts',
      JSON.stringify({
        onGoNext: ['shift+ArrowRight'],
        onGoPrev: ['shift+ArrowLeft'],
        onGoBack: ['shift+ArrowLeft'],
        onGoForward: ['shift+ArrowRight'],
      }),
    );
    const shortcuts = loadShortcuts();
    expect(shortcuts.onGoNext.keys).not.toContain('shift+ArrowRight');
    expect(shortcuts.onGoPrev.keys).not.toContain('shift+ArrowLeft');
    expect(shortcuts.onGoBack.keys).not.toContain('shift+ArrowLeft');
    expect(shortcuts.onGoForward.keys).not.toContain('shift+ArrowRight');
    // Narration keeps the chord through the goLeft/goRight handlers.
    expect(shortcuts.onGoRight.keys).toContain('shift+ArrowRight');
    expect(shortcuts.onGoLeft.keys).toContain('shift+ArrowLeft');
  });
});
