import clsx from 'clsx';
import React, { useCallback, useEffect, useRef } from 'react';
import { FaHeadphones } from 'react-icons/fa6';
import { RiArrowLeftSLine, RiArrowRightSLine } from 'react-icons/ri';
import { RiArrowGoBackLine, RiArrowGoForwardLine } from 'react-icons/ri';
import { RiArrowLeftDoubleLine, RiArrowRightDoubleLine } from 'react-icons/ri';
import { useReaderStore } from '@/store/readerStore';
import { useTranslation } from '@/hooks/useTranslation';
import { getNarration } from '@/services/narration/speakMode';
import NarrationControls from '@/components/apothecary/NarrationControls';
import type { FooterBarChildProps } from './types';
import { getNavigationIcon } from './utils';
import PageJumpInput from './PageJumpInput';

/* Chrome icon button — the shared components/Button still carries the
   retired daisyUI `btn btn-ghost`, which is outside this fence; the footer
   uses the apothecary ghost recipe directly: sharp, hairline-free, the
   stamp hover comes from chrome.css's header/footer scope. */
const NavButton: React.FC<{
  icon: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  label?: string;
  className?: string;
}> = ({ icon, onClick, disabled = false, label, className }) => (
  <button
    type='button'
    className={clsx(
      'chrome-btn chrome-btn-icon h-8 min-h-8 w-8',
      disabled && 'chrome-ghost-disabled opacity-50',
      className,
    )}
    title={label}
    aria-label={label}
    onClick={disabled ? undefined : onClick}
  >
    {/* react-icons size to 1em; the chrome typeface runs at 10px, so force
        explicit dimensions + colour here instead of relying on CSS that can
        lose to specificity. */}
    {React.isValidElement(icon)
      ? React.cloneElement(icon as React.ReactElement<{ size?: number | string; color?: string }>, {
          size: 16,
          color: 'currentColor',
        })
      : icon}
  </button>
);

const DesktopFooterBar: React.FC<FooterBarChildProps> = ({
  bookKey,
  gridInsets,
  progressValid,
  progressFraction,
  navigationHandlers,
  forceMobileLayout,
  onSpeakText,
}) => {
  const _ = useTranslation();
  // Selector subscriptions only (SNAPPINESS §2.5) — see FooterBar.
  const hoveredBookKey = useReaderStore((s) => s.hoveredBookKey);
  const getView = useReaderStore((s) => s.getView);
  const getViewSettings = useReaderStore((s) => s.getViewSettings);
  // Rendered (headphone tint) — primitive select, immune to the per-sentence
  // viewStates churn during narration.
  const ttsEnabled = useReaderStore((s) => s.viewStates[bookKey]?.ttsEnabled ?? false);
  const view = getView(bookKey);
  const viewSettings = getViewSettings(bookKey);

  const [progressValue, setProgressValue] = React.useState(
    progressValid ? progressFraction * 100 : 0,
  );

  const rangeInputRef = useRef<HTMLInputElement>(null);
  // True between pointerdown and pointerup on the scrubber (SNAPPINESS
  // §2.10): while scrubbing, moves update the thumb only; one navigation
  // fires on release. Keyboard changes never set this flag, so arrow keys
  // keep their discrete debounced navigation.
  const scrubbingRef = useRef(false);

  useEffect(() => {
    if (hoveredBookKey !== bookKey) {
      if (rangeInputRef.current && document.activeElement === rangeInputRef.current) {
        rangeInputRef.current.blur();
      }
    }
  }, [hoveredBookKey, bookKey]);

  useEffect(() => {
    if (progressValid) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setProgressValue(progressFraction * 100);
    }
  }, [progressValid, progressFraction]);

  const handleProgressChange = useCallback(
    (value: number) => {
      setProgressValue(value);
      // Pointer scrub: thumb/label only — the book navigates once, on
      // release. Keyboard and programmatic changes keep the debounced
      // preview navigation they always had.
      if (!scrubbingRef.current) {
        navigationHandlers.onProgressChange(value);
      }
    },
    [navigationHandlers],
  );

  const handleProgressCommit = useCallback(
    (value: number) => {
      scrubbingRef.current = false;
      setProgressValue(value);
      navigationHandlers.onProgressCommit(value);
    },
    [navigationHandlers],
  );

  const isMobile = window.innerWidth < 640 || window.innerHeight < 640;

  // UX spec E: when narration owns the plain arrow keys, say so — typed,
  // muted, discoverable. The session registers ASYNC (the text layer loads
  // in the background), so poll for it — a one-shot mount lookup missed it
  // every time (review fix #2).
  const [narrationOwnsKeys, setNarrationOwnsKeys] = React.useState(false);
  useEffect(() => {
    let cleanup: (() => void) | undefined;
    const attach = () => {
      const entry = getNarration(bookKey);
      if (!entry) return false;
      const sync = () => setNarrationOwnsKeys(entry.controller.active);
      sync();
      entry.controller.addEventListener('unit-change', sync);
      entry.controller.addEventListener('stopped', sync);
      cleanup = () => {
        entry.controller.removeEventListener('unit-change', sync);
        entry.controller.removeEventListener('stopped', sync);
      };
      return true;
    };
    if (attach()) return cleanup;
    const poll = setInterval(() => {
      if (attach()) clearInterval(poll);
    }, 1500);
    return () => {
      clearInterval(poll);
      cleanup?.();
    };
  }, [bookKey]);

  return (
    <div
      className={clsx(
        'hidden h-8 w-full items-center gap-x-4 overflow-x-auto px-4',
        !forceMobileLayout && 'sm:flex',
      )}
      style={{
        bottom: isMobile ? `${gridInsets.bottom * 0.33}px` : '0px',
        scrollbarWidth: 'none',
        msOverflowStyle: 'none',
      }}
    >
      {!viewSettings?.showPaginationButtons && (
        <NavButton
          icon={getNavigationIcon(
            viewSettings?.rtl,
            <RiArrowLeftDoubleLine />,
            <RiArrowRightDoubleLine />,
          )}
          onClick={navigationHandlers.onPrevSection}
          label={_('Previous Section')}
        />
      )}
      {!viewSettings?.showPaginationButtons && (
        <NavButton
          icon={getNavigationIcon(viewSettings?.rtl, <RiArrowLeftSLine />, <RiArrowRightSLine />)}
          onClick={navigationHandlers.onPrevPage}
          label={_('Previous Page')}
        />
      )}
      <NavButton
        icon={getNavigationIcon(viewSettings?.rtl, <RiArrowGoBackLine />, <RiArrowGoForwardLine />)}
        onClick={navigationHandlers.onGoBack}
        label={_('Go Back')}
        disabled={!view?.history.canGoBack}
      />
      <NavButton
        icon={getNavigationIcon(viewSettings?.rtl, <RiArrowGoForwardLine />, <RiArrowGoBackLine />)}
        onClick={navigationHandlers.onGoForward}
        label={_('Go Forward')}
        disabled={!view?.history.canGoForward}
      />
      {progressValid && <PageJumpInput bookKey={bookKey} className='mx-2 text-sm' />}
      {narrationOwnsKeys && (
        <span className='typed text-mutedink hidden whitespace-nowrap text-[8.5px] md:inline'>
          {_('← → SKIP SENTENCES · SHIFT FOR PAGES')}
        </span>
      )}
      <input
        ref={rangeInputRef}
        type='range'
        className='chrome-range mx-2 min-w-0 flex-1'
        min={0}
        max={100}
        aria-label={_('Jump to Location')}
        value={progressValue}
        onPointerDown={() => {
          scrubbingRef.current = true;
        }}
        onPointerUp={(e) => {
          if (!scrubbingRef.current) return;
          handleProgressCommit(parseInt(e.currentTarget.value, 10));
        }}
        onPointerCancel={(e) => {
          // A cancelled drag still lands where the thumb sits — leaving the
          // thumb ahead of the book would desync the always-on progress rule.
          if (!scrubbingRef.current) return;
          handleProgressCommit(parseInt(e.currentTarget.value, 10));
        }}
        onChange={(e) => handleProgressChange(parseInt(e.target.value, 10))}
      />
      <NarrationControls bookKey={bookKey} />
      <NavButton
        icon={<FaHeadphones className={ttsEnabled ? 'text-stamp' : ''} />}
        onClick={onSpeakText!}
        label={_('Speak')}
      />
      {!viewSettings?.showPaginationButtons && (
        <NavButton
          icon={getNavigationIcon(viewSettings?.rtl, <RiArrowRightSLine />, <RiArrowLeftSLine />)}
          onClick={navigationHandlers.onNextPage}
          label={_('Next Page')}
        />
      )}
      {!viewSettings?.showPaginationButtons && (
        <NavButton
          icon={getNavigationIcon(
            viewSettings?.rtl,
            <RiArrowRightDoubleLine />,
            <RiArrowLeftDoubleLine />,
          )}
          onClick={navigationHandlers.onNextSection}
          label={_('Next Section')}
        />
      )}
    </div>
  );
};

export default DesktopFooterBar;
