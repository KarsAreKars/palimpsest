// Regression test for docs/review/UI_SNAPPINESS.md §2.7 — on the Tauri
// desktop, handlePageFlip used to await a tauriGetWindowLogicalPosition()
// IPC round-trip on EVERY click before it could even classify the click
// zone. The window origin only changes on window move/resize, so it must be
// cached across clicks and invalidated by the window's own moved/resized
// events.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';

const h = vi.hoisted(() => ({
  appService: { isMobileApp: false, isMobile: false } as {
    isMobileApp: boolean;
    isMobile: boolean;
  },
  viewSettings: {
    disableClick: false,
    disableSwipe: false,
    fullscreenClickArea: false,
    swapClickArea: false,
    readingRulerEnabled: false,
    rtl: false,
    scrolled: false,
  } as Record<string, unknown>,
  viewState: { inited: true } as Record<string, unknown> | null,
  settingsState: { settings: { hardwarePageTurner: undefined as unknown } },
  // Handlers captured from the Tauri window event subscriptions so tests can
  // simulate the OS window moving/resizing.
  movedHandlers: [] as Array<() => void>,
  resizedHandlers: [] as Array<() => void>,
}));

vi.mock('@/utils/bridge', () => ({
  interceptKeys: vi.fn(),
  getScreenBrightness: vi.fn(),
  setScreenBrightness: vi.fn(),
  refreshEinkScreen: vi.fn(() => Promise.resolve({ success: true })),
}));

vi.mock('@/services/environment', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/environment')>();
  return { ...actual, isTauriAppPlatform: () => true };
});

vi.mock('@/utils/window', () => ({
  tauriGetWindowLogicalPosition: vi.fn(() => Promise.resolve({ x: 100, y: 40 })),
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onMoved: vi.fn((handler: () => void) => {
      h.movedHandlers.push(handler);
      return Promise.resolve(() => {});
    }),
    onResized: vi.fn((handler: () => void) => {
      h.resizedHandlers.push(handler);
      return Promise.resolve(() => {});
    }),
  }),
}));

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ appService: h.appService }),
}));
vi.mock('@/store/readerStore', () => ({
  useReaderStore: Object.assign(
    () => ({
      getViewSettings: () => h.viewSettings,
      getViewState: () => h.viewState,
      hoveredBookKey: null,
      setHoveredBookKey: vi.fn(),
    }),
    { getState: () => ({ hoveredBookKey: null }) },
  ),
}));
vi.mock('@/store/bookDataStore', () => ({
  useBookDataStore: () => ({ getBookData: () => ({ book: {} }) }),
}));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: Object.assign(
    (selector?: (s: typeof h.settingsState) => unknown) =>
      selector ? selector(h.settingsState) : h.settingsState,
    { getState: () => h.settingsState },
  ),
}));
vi.mock('@/store/sidebarStore', () => ({
  useSidebarStore: Object.assign(() => ({}), { getState: () => ({ sideBarBookKey: 'book-1' }) }),
}));

import { tauriGetWindowLogicalPosition } from '@/utils/window';
import { usePagination, resetTauriWindowOriginCache } from '@/app/reader/hooks/usePagination';

const BOOK_KEY = 'book-1';

const setup = () => {
  const viewRef = { current: null };
  const container = document.createElement('div');
  const containerRef = { current: container };
  return renderHook(() => usePagination(BOOK_KEY, viewRef, containerRef));
};

const clickAt = async (result: { current: ReturnType<typeof usePagination> }, screenX: number) => {
  await act(async () => {
    await result.current.handlePageFlip(
      new MessageEvent('message', {
        data: { type: 'iframe-single-click', bookKey: BOOK_KEY, screenX, screenY: 300 },
      }),
    );
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  h.movedHandlers.length = 0;
  h.resizedHandlers.length = 0;
  resetTauriWindowOriginCache();
});

afterEach(() => {
  cleanup();
});

describe('usePagination Tauri window-origin cache (UI_SNAPPINESS §2.7)', () => {
  test('fetches the window position once across many clicks', async () => {
    const { result } = setup();
    await clickAt(result, 500);
    await clickAt(result, 500);
    await clickAt(result, 500);
    expect(tauriGetWindowLogicalPosition).toHaveBeenCalledTimes(1);
  });

  test('subscribes to the window moved/resized events for invalidation', async () => {
    const { result } = setup();
    await clickAt(result, 500);
    // Let the lazily-started watch attach its listeners.
    await act(async () => {});
    expect(h.movedHandlers.length).toBeGreaterThan(0);
    expect(h.resizedHandlers.length).toBeGreaterThan(0);
  });

  test('refetches after the window moves', async () => {
    const { result } = setup();
    await clickAt(result, 500);
    await act(async () => {});
    expect(tauriGetWindowLogicalPosition).toHaveBeenCalledTimes(1);

    h.movedHandlers.forEach((handler) => handler());
    await clickAt(result, 500);
    expect(tauriGetWindowLogicalPosition).toHaveBeenCalledTimes(2);
  });

  test('refetches after the window resizes', async () => {
    const { result } = setup();
    await clickAt(result, 500);
    await act(async () => {});
    expect(tauriGetWindowLogicalPosition).toHaveBeenCalledTimes(1);

    h.resizedHandlers.forEach((handler) => handler());
    await clickAt(result, 500);
    expect(tauriGetWindowLogicalPosition).toHaveBeenCalledTimes(2);
  });
});
