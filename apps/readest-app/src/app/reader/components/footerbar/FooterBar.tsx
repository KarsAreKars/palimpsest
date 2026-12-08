import clsx from 'clsx';
import React, { useCallback, useMemo, useEffect, useRef } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useSpatialNavigation } from '@/app/reader/hooks/useSpatialNavigation';
import { useReaderStore } from '@/store/readerStore';
import { useSidebarStore } from '@/store/sidebarStore';
import { useBookDataStore } from '@/store/bookDataStore';
import { FIXED_LAYOUT_FORMATS } from '@/types/book';
import { useTranslation } from '@/hooks/useTranslation';
import { useDeviceControlStore } from '@/store/deviceStore';
import { eventDispatcher } from '@/utils/event';
import type { FooterBarProps, NavigationHandlers, FooterBarChildProps } from './types';
import { debounce } from '@/utils/debounce';
import { isForcedMobileLayout } from '../../utils/mobileLayout';
import MobileFooterBar from './MobileFooterBar';
import DesktopFooterBar from './DesktopFooterBar';
import { getFooterBarPosition } from './position';
import TTSControl from '../tts/TTSControl';
import ProfOverlay from '../professor/ProfOverlay';
import ProfAnnotations from '../professor/ProfAnnotations';

const FooterBar: React.FC<FooterBarProps> = ({
  bookKey,
  bookFormat,
  section,
  pageinfo,
  isHoveredAnim,
  gridInsets,
}) => {
  const _ = useTranslation();
  const { appService } = useEnv();
  // Selector subscriptions only (SNAPPINESS §2.5): broad store subscriptions
  // re-rendered the footer on every narration sentence mark. Everything the
  // footer renders besides these reads arrives via props (section/pageinfo),
  // which already refresh it once per relocate.
  const getConfig = useBookDataStore((s) => s.getConfig);
  const setConfig = useBookDataStore((s) => s.setConfig);
  const getBookData = useBookDataStore((s) => s.getBookData);
  const hoveredBookKey = useReaderStore((s) => s.hoveredBookKey);
  const setHoveredBookKey = useReaderStore((s) => s.setHoveredBookKey);
  const bottomBarTab = useReaderStore((s) => s.bottomBarTab);
  const setBottomBarTab = useReaderStore((s) => s.setBottomBarTab);
  const getView = useReaderStore((s) => s.getView);
  const getViewState = useReaderStore((s) => s.getViewState);
  const getProgress = useReaderStore((s) => s.getProgress);
  const getViewSettings = useReaderStore((s) => s.getViewSettings);
  // Rendered (speak-button state, tab routing): subscribe as a primitive so
  // the per-sentence viewStates churn does not re-render the footer.
  const ttsEnabled = useReaderStore((s) => s.viewStates[bookKey]?.ttsEnabled ?? false);
  const { isSideBarVisible, isSideBarPinned, setSideBarVisible } = useSidebarStore();
  const { acquireBackKeyInterception, releaseBackKeyInterception } = useDeviceControlStore();

  const view = getView(bookKey);
  const bookData = getBookData(bookKey);
  const progress = getProgress(bookKey);
  const viewSettings = getViewSettings(bookKey);

  const actionTab = hoveredBookKey === bookKey ? bottomBarTab : '';
  // The footer carries the reading progress rule, so on desktop it stays
  // on screen permanently — the user should never have to hunt for their
  // place. Mobile keeps the hover/tap reveal so the page keeps its room.
  // Palimpsest: desktop app — the footer (progress rule + transport) is
  // always on screen. Hover-gating hid the only always-visible progress
  // chrome and read as a bug (#round-7 hotfix).
  const isVisible = true;

  const progressInfo = useMemo(
    () => (FIXED_LAYOUT_FORMATS.has(bookFormat) ? section : pageinfo),
    [bookFormat, section, pageinfo],
  );

  const progressValid = !!progressInfo && progressInfo.total > 0 && progressInfo.current >= 0;
  const progressFraction = useMemo(() => {
    if (progressValid && progressInfo.total > 0 && progressInfo.current >= 0) {
      return (progressInfo.current + 1) / progressInfo.total;
    }
    return 0;
  }, [progressValid, progressInfo]);

  // Drag preview (mobile panel slider): debounced so a scrub costs at most
  // ten navigations a second. The desktop scrubber no longer uses this while
  // dragging — it commits once on release via handleProgressCommit below
  // (SNAPPINESS §2.10).
  const handleProgressChange = useMemo(
    () =>
      debounce((value: number) => {
        view?.goToFraction(value / 100.0);
      }, 100),
    [view],
  );

  // Commit-on-release: one navigation for the whole scrub.
  const handleProgressCommit = useCallback(
    (value: number) => {
      handleProgressChange.cancel();
      view?.goToFraction(value / 100.0);
    },
    [view, handleProgressChange],
  );

  const handleGoPrevPage = useCallback(() => {
    view?.renderer.prev();
  }, [view]);

  const handleGoNextPage = useCallback(() => {
    view?.renderer.next();
  }, [view]);

  const handleGoPrevSection = useCallback(() => {
    view?.renderer.prevSection?.();
  }, [view]);

  const handleGoNextSection = useCallback(() => {
    view?.renderer.nextSection?.();
  }, [view]);

  const handleGoBack = useCallback(() => {
    view?.history.back();
  }, [view]);

  const handleGoForward = useCallback(() => {
    view?.history.forward();
  }, [view]);

  const handleSpeakText = useCallback(async () => {
    if (!view || !progress || !getViewState(bookKey)) return;

    const eventType = ttsEnabled ? 'tts-stop' : 'tts-speak';
    console.info(
      '[tts] handleSpeakText —',
      eventType,
      'bookKey:',
      bookKey,
      'ttsEnabled:',
      ttsEnabled,
    );
    eventDispatcher.dispatch(eventType, { bookKey });
  }, [view, progress, ttsEnabled, getViewState, bookKey]);

  const handleSetActionTab = useCallback(
    (tab: string) => {
      setBottomBarTab(bottomBarTab === tab ? '' : tab);

      if (tab === 'tts') {
        if (ttsEnabled) {
          setHoveredBookKey('');
        }
        handleSpeakText();
      } else if (tab === 'toc') {
        setHoveredBookKey('');
        // Read the config fresh at click time — with selector subscriptions
        // the render-scope read can be a page-turn old, and this spread
        // rewrites the whole viewSettings record.
        const config = getConfig(bookKey);
        if (config?.viewSettings) {
          setConfig(bookKey, { viewSettings: { ...config.viewSettings, sideBarTab: 'toc' } });
        }
        setSideBarVisible(true);
      } else if (tab === 'note') {
        setHoveredBookKey('');
        setSideBarVisible(true);
        const config = getConfig(bookKey);
        if (config?.viewSettings) {
          setConfig(bookKey, {
            viewSettings: { ...config.viewSettings, sideBarTab: 'annotations' },
          });
        }
      }
    },
    [
      bookKey,
      bottomBarTab,
      ttsEnabled,
      getConfig,
      setConfig,
      setBottomBarTab,
      setSideBarVisible,
      setHoveredBookKey,
      handleSpeakText,
    ],
  );

  const navigationHandlers: NavigationHandlers = useMemo(
    () => ({
      onPrevPage: handleGoPrevPage,
      onNextPage: handleGoNextPage,
      onPrevSection: handleGoPrevSection,
      onNextSection: handleGoNextSection,
      onGoBack: handleGoBack,
      onGoForward: handleGoForward,
      onProgressChange: handleProgressChange,
      onProgressCommit: handleProgressCommit,
    }),
    [
      handleGoPrevPage,
      handleGoNextPage,
      handleGoPrevSection,
      handleGoNextSection,
      handleGoBack,
      handleGoForward,
      handleProgressChange,
      handleProgressCommit,
    ],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent | CustomEvent) => {
      if (event instanceof CustomEvent) {
        if (event.detail.keyName === 'Back') {
          setHoveredBookKey('');
          (document.activeElement as HTMLElement)?.blur();
          return true;
        }
      } else {
        if (event.key === 'Escape') {
          setHoveredBookKey('');
          (document.activeElement as HTMLElement)?.blur();
        }
        event.stopPropagation();
      }
      return false;
    },
    [setHoveredBookKey],
  );

  useEffect(() => {
    if (!appService?.isAndroidApp) return;

    if (hoveredBookKey) {
      acquireBackKeyInterception();
      eventDispatcher.onSync('native-key-down', handleKeyDown);
    }
    return () => {
      if (hoveredBookKey) {
        releaseBackKeyInterception();
        eventDispatcher.offSync('native-key-down', handleKeyDown);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hoveredBookKey]);

  const footerBarRef = useRef<HTMLDivElement>(null);
  useSpatialNavigation(footerBarRef, isVisible);

  const forceMobileLayout = isForcedMobileLayout(appService?.isMobile);

  const commonProps: FooterBarChildProps = {
    bookKey,
    gridInsets,
    actionTab,
    progressValid,
    progressFraction,
    navigationHandlers,
    forceMobileLayout,
    onSetActionTab: handleSetActionTab,
    onSpeakText: handleSpeakText,
  };

  const needHorizontalScroll =
    (viewSettings?.vertical && viewSettings?.scrolled) ||
    (bookData?.isFixedLayout && viewSettings?.zoomLevel && viewSettings.zoomLevel > 100);

  const containerClasses = clsx(
    'footer-bar bottom-0 left-0 z-10 flex w-full flex-col',
    !forceMobileLayout && 'sm:h-[52px] sm:bg-paper',
    'not-eink:border-ink/20 eink:border-ink border-t',
    'transition-[opacity,transform] duration-300',
    getFooterBarPosition(forceMobileLayout || window.innerWidth < 640, isSideBarPinned),
    appService?.hasRoundedWindow && 'rounded-window-bottom-right',
    !isSideBarVisible && appService?.hasRoundedWindow && 'rounded-window-bottom-left',
    isHoveredAnim && 'hover-bar-anim',
    !forceMobileLayout &&
      (needHorizontalScroll ? 'sm:!bottom-3 sm:!h-10 sm:justify-end' : 'sm:justify-center'),
    isVisible
      ? 'pointer-events-auto translate-y-0 opacity-100'
      : forceMobileLayout
        ? 'pointer-events-none translate-y-full opacity-0'
        : 'pointer-events-none translate-y-full opacity-0 sm:translate-y-0',
  );

  return (
    <>
      {/* Main footer container */}
      <div
        ref={footerBarRef}
        role='contentinfo'
        aria-label={_('Footer Bar')}
        className={containerClasses}
        dir={viewSettings?.rtl ? 'rtl' : 'ltr'}
        onFocus={() => !appService?.isMobile && setHoveredBookKey(bookKey)}
        onMouseLeave={() => window.innerWidth >= 640 && setHoveredBookKey('')}
      >
        <MobileFooterBar {...commonProps} />
        <DesktopFooterBar {...commonProps} />
      </div>
      {isVisible && needHorizontalScroll && (
        <div className='bg-paper pointer-events-none absolute bottom-0 left-0 hidden h-3 w-full sm:block' />
      )}

      <TTSControl bookKey={bookKey} gridInsets={gridInsets} />
      {/* Palimpsest: the narrator's transport lives in the footer's right
          cluster (NarrationControls inside DesktopFooterBar) — no floating
          plate; the book keeps talking while the user navigates. */}
      {/* Palimpsest: the "Hey Prof" overlay (⌥Space) — HP-1 bubble. */}
      <ProfOverlay bookKey={bookKey} />
      {/* Palimpsest: the professor's pen — HP-2 page annotations. */}
      <ProfAnnotations bookKey={bookKey} />
    </>
  );
};

export default FooterBar;
