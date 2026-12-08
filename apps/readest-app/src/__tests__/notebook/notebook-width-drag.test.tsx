import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import Notebook from '@/app/reader/components/notebook/Notebook';

/**
 * SNAPPINESS §2.9: dragging the pinned notebook's width handle must not
 * write the store (and thereby relayout the book) per pointermove. The drag
 * paints a 1px "intended edge" and commits exactly once, on release.
 */

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string) => key,
}));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: {}, appService: { isMobile: false, hasRoundedWindow: false } }),
}));
vi.mock('@/hooks/useShortcuts', () => ({ default: () => {} }));
vi.mock('@/helpers/settings', () => ({ saveSysSettings: vi.fn() }));
vi.mock('@/app/reader/utils/annotatorUtil', () => ({
  removeBookNoteOverlays: vi.fn(),
  removeEmptyAnnotationPlaceholder: vi.fn(() => null),
}));
vi.mock('@/components/Overlay', () => ({ Overlay: () => null }));
vi.mock('@/app/reader/components/notebook/StudyTab', () => ({ default: () => null }));
vi.mock('@/app/reader/components/notebook/Header', () => ({ default: () => null }));
vi.mock('@/app/reader/components/notebook/NotebookTabNavigation', () => ({
  default: () => null,
}));
vi.mock('@/hooks/useSwipeToDismiss', () => ({
  useSwipeToDismiss: () => ({
    panelRef: { current: null },
    overlayRef: { current: null },
    panelHeight: { current: 0 },
    handleVerticalDragStart: vi.fn(),
  }),
}));

const setNotebookWidthFrac = vi.fn();
let notebookState: Record<string, unknown>;

const makeNotebookState = (overrides: Record<string, unknown> = {}) => ({
  isNotebookVisible: true,
  isNotebookPinned: true,
  notebookActiveTab: 'study',
  notebookWidthFrac: 0.35,
  notebookNewAnnotation: null,
  notebookNewHighlightId: null,
  setNotebookWidthFrac,
  setNotebookPin: vi.fn(),
  setNotebookWidth: vi.fn(),
  setNotebookVisible: vi.fn(),
  toggleNotebookPin: vi.fn(),
  setNotebookNewAnnotation: vi.fn(),
  setNotebookNewHighlightId: vi.fn(),
  setNotebookEditAnnotation: vi.fn(),
  setNotebookActiveTab: vi.fn(),
  ...overrides,
});

vi.mock('@/store/notebookStore', () => {
  const useNotebookStore = (() => notebookState) as unknown as (() => Record<string, unknown>) & {
    getState: () => Record<string, unknown>;
  };
  useNotebookStore.getState = () => notebookState;
  return { useNotebookStore };
});
vi.mock('@/store/settingsStore', () => {
  const state = () => ({
    settings: {
      globalReadSettings: {
        notebookWidth: 0.35,
        isNotebookPinned: true,
        isNotebookVisible: true,
        notebookActiveTab: 'study',
      },
    },
  });
  const useSettingsStore = Object.assign(() => state(), { getState: () => state() });
  return { useSettingsStore };
});
vi.mock('@/store/themeStore', () => ({
  useThemeStore: () => ({
    updateAppTheme: vi.fn(),
    safeAreaInsets: null,
    systemUIVisible: false,
    statusBarHeight: 0,
  }),
}));
vi.mock('@/store/sidebarStore', () => ({
  useSidebarStore: () => ({ sideBarBookKey: 'book-1' }),
}));
vi.mock('@/store/bookDataStore', () => ({
  useBookDataStore: () => ({
    getBookData: () => ({ bookDoc: { metadata: { language: 'en' } } }),
    getConfig: () => null,
    saveConfig: vi.fn(),
    updateBooknotes: vi.fn(),
  }),
}));
vi.mock('@/store/readerStore', () => ({
  useReaderStore: () => ({
    getViewsById: () => [],
    getViewSettings: () => ({ rtl: false, isEink: false }),
  }),
}));

beforeEach(() => {
  notebookState = makeNotebookState();
  setNotebookWidthFrac.mockClear();
  Object.defineProperty(window, 'innerWidth', { value: 1000, configurable: true });
  // jsdom has no pointer capture.
  window.HTMLElement.prototype.setPointerCapture = vi.fn();
});

afterEach(() => {
  cleanup();
});

const getHandle = () => screen.getByRole('slider', { name: 'Resize Notebook' });

describe('Notebook width drag (SNAPPINESS §2.9)', () => {
  it('does not touch the store during the drag; commits once on release', () => {
    render(<Notebook />);
    const handle = getHandle();

    fireEvent.pointerDown(handle, { clientX: 500, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 450 });
    fireEvent.pointerMove(handle, { clientX: 400 });

    // Dragging left from 0.35 by 100px of a 1000px window → 0.45, but the
    // store must not hear about it yet — each write is a book relayout.
    expect(setNotebookWidthFrac).not.toHaveBeenCalled();

    // The 1px ink edge tracks the pointer instead: left = 1000 - 450 - 1.
    const edge = document.querySelector('[data-notebook-width-edge]') as HTMLElement;
    expect(edge).toBeTruthy();
    expect(edge.style.left).toBe('549px');

    fireEvent.pointerUp(handle, { clientX: 400 });
    expect(setNotebookWidthFrac).toHaveBeenCalledTimes(1);
    expect(setNotebookWidthFrac.mock.calls[0]![0]).toBeCloseTo(0.45, 5);
    expect(document.querySelector('[data-notebook-width-edge]')).toBeNull();
  });

  it('clamps the commit to the 0.15–0.85 range', () => {
    render(<Notebook />);
    const handle = getHandle();

    fireEvent.pointerDown(handle, { clientX: 900, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: -5000 });
    fireEvent.pointerUp(handle, { clientX: -5000 });

    expect(setNotebookWidthFrac).toHaveBeenCalledTimes(1);
    expect(setNotebookWidthFrac).toHaveBeenCalledWith(0.85);
  });

  it('sizes the unpinned overlay imperatively during the drag (no book reflow either way)', () => {
    notebookState = makeNotebookState({ isNotebookPinned: false });
    const { container } = render(<Notebook />);
    const handle = getHandle();

    fireEvent.pointerDown(handle, { clientX: 500, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 400 });

    expect(setNotebookWidthFrac).not.toHaveBeenCalled();
    const panel = container.querySelector('.notebook-container') as HTMLElement;
    expect(panel.style.width).toBe('45%');

    fireEvent.pointerUp(handle, { clientX: 400 });
    expect(setNotebookWidthFrac).toHaveBeenCalledTimes(1);
  });

  it('keyboard resize still commits discretely', () => {
    render(<Notebook />);
    const handle = getHandle();

    fireEvent.keyDown(handle, { key: 'ArrowLeft' });
    expect(setNotebookWidthFrac).toHaveBeenCalledTimes(1);
    expect(setNotebookWidthFrac.mock.calls[0]![0]).toBeCloseTo(0.37, 5);
  });
});
