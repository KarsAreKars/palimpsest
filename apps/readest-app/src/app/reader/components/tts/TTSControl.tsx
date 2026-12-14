import clsx from 'clsx';
import React, { useEffect, useRef, useState } from 'react';
import { useThemeStore } from '@/store/themeStore';
import { useReaderStore } from '@/store/readerStore';
import { useTranslation } from '@/hooks/useTranslation';
import { useTTSControl } from '@/app/reader/hooks/useTTSControl';
import { useNarration } from '@/app/reader/hooks/useNarration';
import { useTTSDownloads } from '@/app/reader/hooks/useTTSDownloads';
import { useBookProgress } from '@/store/readerProgressStore';
import { Insets } from '@/types/misc';
import { eventDispatcher } from '@/utils/event';
import TTSMiniPlayer from './TTSMiniPlayer';
import TTSPlayerSheet from './TTSPlayerSheet';
import { useMiniPlayerAutoHide } from './useMiniPlayerAutoHide';

interface TTSControlProps {
  bookKey: string;
  gridInsets: Insets;
}

const TTSControl: React.FC<TTSControlProps> = ({ bookKey, gridInsets }) => {
  const _ = useTranslation();
  const { safeAreaInsets } = useThemeStore();
  const { getViewSettings, getView } = useReaderStore();

  const [showPlayerSheet, setShowPlayerSheet] = useState(false);
  const backButtonTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [shouldMountBackButton, setShouldMountBackButton] = useState(false);
  const [isBackButtonVisible, setIsBackButtonVisible] = useState(false);

  const tts = useTTSControl({
    bookKey,
    onRequestHidePanel: () => setShowPlayerSheet(false),
  });
  // Palimpsest: loads the book's narration session (when its text layer
  // exists) and registers it for the speak/click/keyboard wiring above.
  const narration = useNarration({ bookKey });

  const downloads = useTTSDownloads(bookKey, tts.getController, showPlayerSheet);
  const activeSectionIndex = useBookProgress(bookKey)?.index ?? null;
  const renderedContents = getView(bookKey)?.renderer?.getContents?.() ?? [];
  const narratorIsOnScreen =
    narration.narratorPage !== null &&
    renderedContents.some((content) => content.index === narration.narratorPage! - 1);
  // A spread can show two pages at once. Do not compare only against the
  // spread's first index: on the right-hand page that leaves the plate stuck
  // visible even after the user manually returns to the narrator.
  const showNarrationReturn = narration.narratorPage !== null && !narratorIsOnScreen;
  const showReturnButton = tts.showBackToCurrentTTSLocation || showNarrationReturn;
  if (narration.narratorPage !== null) {
    console.info('narration: return-check', {
      narratorPage: narration.narratorPage,
      visiblePage: narration.visiblePage,
      progressIndex: activeSectionIndex,
      showNarrationReturn,
    });
  }

  const viewSettings = getViewSettings(bookKey);
  const isEink = viewSettings?.isEink ?? false;
  const playerStyle = viewSettings?.ttsPlayerStyle ?? 'full';
  const hasTimeline = tts.ttsClientsInited && tts.handleSupportsPlaybackInfo();
  // Palimpsest (2026-09-07): the floating gray pill duplicated the oak
  // NarrationBar, so its render is gated OFF — but this component must keep
  // mounting: it hosts useTTSControl (event bridge) and useNarration
  // (session loader). Removing the mount kills narration outright, as we
  // learned the hard way. The 'Back to Read Aloud' return button stays.
  const SHOW_LEGACY_PILL = false;
  const miniPlayerMounted = SHOW_LEGACY_PILL && tts.showIndicator && !showPlayerSheet;
  const miniPlayerVisible = useMiniPlayerAutoHide(bookKey, playerStyle, miniPlayerMounted);

  useEffect(() => {
    if (showReturnButton) {
      setShouldMountBackButton(true);
      const fadeInTimeout = setTimeout(() => {
        setIsBackButtonVisible(true);
      }, 10);
      return () => clearTimeout(fadeInTimeout);
    } else {
      setIsBackButtonVisible(false);
      if (backButtonTimeoutRef.current) {
        clearTimeout(backButtonTimeoutRef.current);
      }
      backButtonTimeoutRef.current = setTimeout(() => {
        setShouldMountBackButton(false);
      }, 300);
      return;
    }
  }, [showReturnButton]);

  const handleExpand = () => {
    // The mini player mounts as soon as the session starts; the full sheet
    // needs initialized clients (voices, timeline), so ignore taps until then.
    if (!tts.ttsClientsInited) return;
    tts.refreshTtsLang();
    setShowPlayerSheet(true);
  };

  const handleStop = () => {
    eventDispatcher.dispatch('tts-stop', { bookKey });
  };

  return (
    <>
      {shouldMountBackButton && (
        <div
          className={clsx(
            'absolute left-1/2 top-0 z-50 -translate-x-1/2',
            'transition-opacity duration-300',
            isBackButtonVisible ? 'opacity-100' : 'opacity-0',
            safeAreaInsets?.top ? '' : 'py-1',
          )}
          style={{
            top: `${safeAreaInsets?.top || 0}px`,
          }}
        >
          <button
            onClick={
              showNarrationReturn ? narration.jumpToNarration : tts.handleBackToCurrentTTSLocation
            }
            className={clsx(
              // a floating catalogue plate, not a pill: hairline frame,
              // lift shadow, typed label in the stamp of the reader.
              'plate plate-interactive chrome-lift eink-bordered typed whitespace-nowrap px-4 text-[10px] text-stamp',
              safeAreaInsets?.top ? 'h-11' : 'h-9',
            )}
          >
            {showNarrationReturn
              ? _('Back to narration · page {{page}}', { page: narration.narratorPage })
              : _('Back to Read Aloud')}
          </button>
        </div>
      )}
      {/* One surface at a time: the sheet replaces the mini player while open.
          Mounts on showIndicator alone so the card appears the moment the
          session starts, before the TTS clients finish initializing. */}
      {miniPlayerMounted && (
        <TTSMiniPlayer
          bookKey={bookKey}
          isPlaying={tts.isPlaying}
          isEink={isEink}
          visible={miniPlayerVisible}
          hasTimeline={hasTimeline}
          timeoutTimestamp={tts.timeoutTimestamp}
          chapterRemainingSec={tts.chapterRemainingSec}
          gridInsets={gridInsets}
          onTogglePlay={tts.handleTogglePlay}
          onBackward={tts.handleBackward}
          onForward={tts.handleForward}
          onStop={handleStop}
          onExpand={handleExpand}
          onGetPlaybackInfo={tts.handleGetPlaybackInfo}
        />
      )}
      {SHOW_LEGACY_PILL && tts.ttsClientsInited && showPlayerSheet && (
        <TTSPlayerSheet
          bookKey={bookKey}
          isOpen={showPlayerSheet}
          ttsLang={tts.ttsLang}
          isPlaying={tts.isPlaying}
          hasTimeline={hasTimeline}
          timeoutOption={tts.timeoutOption}
          timeoutTimestamp={tts.timeoutTimestamp}
          chapterRemainingSec={tts.chapterRemainingSec}
          onClose={() => setShowPlayerSheet(false)}
          onTogglePlay={tts.handleTogglePlay}
          onBackward={tts.handleBackward}
          onForward={tts.handleForward}
          onSetRate={tts.handleSetRate}
          onGetVoices={tts.handleGetVoices}
          onSetVoice={tts.handleSetVoice}
          onGetVoiceId={tts.handleGetVoiceId}
          onSelectTimeout={tts.handleSelectTimeout}
          onSeek={tts.handleSeekTo}
          onSeekPreview={tts.handleSeekPreview}
          onGetPlaybackInfo={tts.handleGetPlaybackInfo}
          downloads={downloads}
          activeSectionIndex={activeSectionIndex}
        />
      )}
    </>
  );
};

export default TTSControl;
