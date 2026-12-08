import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import DesktopFooterBar from '@/app/reader/components/footerbar/DesktopFooterBar';
import type { NavigationHandlers } from '@/app/reader/components/footerbar/types';

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string) => key,
}));

// Selector-aware store mock (SNAPPINESS §2.5): DesktopFooterBar subscribes
// with selectors, so the mock applies the selector when one is passed.
vi.mock('@/store/readerStore', () => {
  const state = () => ({
    hoveredBookKey: 'book-1',
    viewStates: { 'book-1': { ttsEnabled: false } },
    getView: () => null,
    getViewSettings: () => ({ rtl: false, showPaginationButtons: false }),
  });
  return {
    useReaderStore: <T,>(selector?: (s: ReturnType<typeof state>) => T) =>
      selector ? selector(state()) : (state() as unknown as T),
  };
});

// No live narration session in these tests; the ownership chip stays hidden.
vi.mock('@/services/narration/speakMode', () => ({ getNarration: () => null }));
vi.mock('@/components/apothecary/NarrationControls', () => ({ default: () => null }));
vi.mock('@/app/reader/components/footerbar/PageJumpInput', () => ({ default: () => null }));

const makeHandlers = (): NavigationHandlers => ({
  onPrevPage: vi.fn(),
  onNextPage: vi.fn(),
  onPrevSection: vi.fn(),
  onNextSection: vi.fn(),
  onGoBack: vi.fn(),
  onGoForward: vi.fn(),
  onProgressChange: vi.fn(),
  onProgressCommit: vi.fn(),
});

const renderBar = (handlers: NavigationHandlers) =>
  render(
    <DesktopFooterBar
      bookKey='book-1'
      gridInsets={{ top: 0, right: 0, bottom: 0, left: 0 }}
      actionTab=''
      progressValid={true}
      progressFraction={0.2}
      navigationHandlers={handlers}
      forceMobileLayout={false}
      onSetActionTab={vi.fn()}
      onSpeakText={vi.fn()}
    />,
  );

afterEach(() => {
  cleanup();
});

describe('DesktopFooterBar progress scrubber (SNAPPINESS §2.10)', () => {
  it('navigates once on release, not per drag move', () => {
    const handlers = makeHandlers();
    renderBar(handlers);
    const range = screen.getByLabelText('Jump to Location') as HTMLInputElement;

    fireEvent.pointerDown(range);
    fireEvent.change(range, { target: { value: '40' } });
    fireEvent.change(range, { target: { value: '55' } });
    fireEvent.change(range, { target: { value: '70' } });

    // While scrubbing: thumb moves, the book does not.
    expect(range.value).toBe('70');
    expect(handlers.onProgressChange).not.toHaveBeenCalled();
    expect(handlers.onProgressCommit).not.toHaveBeenCalled();

    fireEvent.pointerUp(range);
    expect(handlers.onProgressCommit).toHaveBeenCalledTimes(1);
    expect(handlers.onProgressCommit).toHaveBeenCalledWith(70);
    expect(handlers.onProgressChange).not.toHaveBeenCalled();
  });

  it('commits on pointercancel too, so the thumb never desyncs from the book', () => {
    const handlers = makeHandlers();
    renderBar(handlers);
    const range = screen.getByLabelText('Jump to Location') as HTMLInputElement;

    fireEvent.pointerDown(range);
    fireEvent.change(range, { target: { value: '62' } });
    fireEvent.pointerCancel(range);

    expect(handlers.onProgressCommit).toHaveBeenCalledTimes(1);
    expect(handlers.onProgressCommit).toHaveBeenCalledWith(62);
  });

  it('keeps keyboard changes on the debounced preview path (no pointer involved)', () => {
    const handlers = makeHandlers();
    renderBar(handlers);
    const range = screen.getByLabelText('Jump to Location') as HTMLInputElement;

    // Arrow-key presses on a range input fire change without pointer events.
    fireEvent.change(range, { target: { value: '30' } });

    expect(handlers.onProgressChange).toHaveBeenCalledTimes(1);
    expect(handlers.onProgressChange).toHaveBeenCalledWith(30);
    expect(handlers.onProgressCommit).not.toHaveBeenCalled();
  });

  it('a release without a preceding grab commits nothing', () => {
    const handlers = makeHandlers();
    renderBar(handlers);
    const range = screen.getByLabelText('Jump to Location') as HTMLInputElement;

    fireEvent.pointerUp(range);
    expect(handlers.onProgressCommit).not.toHaveBeenCalled();
  });
});
