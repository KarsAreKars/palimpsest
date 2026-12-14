/**
 * useNarration — the reader-side narration session (Palimpsest).
 *
 * Loads the book's spoken script (narration.jsonl + manifest + content.md)
 * into a NarrationController, registers it in the speak-mode registry, and
 * wires the reader surface:
 *   - 'narration-word-click' messages (from FoliateViewer's iframe click
 *     interception) → start reading at the clicked word
 *   - unit-change → spoken-page tracking + sentence underline on the text
 *     layer (the reader never force-navigates to the narrator)
 *   - Space / Shift+ArrowRight / Shift+ArrowLeft → pause/resume / next /
 *     previous sentence; plain arrows always turn pages
 *
 * When no narration exists for the book (extraction pending, plain web
 * import), this hook is inert and the upstream TTS path is untouched.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useBookDataStore } from '@/store/bookDataStore';
import { useReaderStore } from '@/store/readerStore';
import { getBookProgress } from '@/store/readerProgressStore';
import { NarrationController } from '@/services/narration/controller';
import { useNarrationSettings } from '@/services/narration/settings';
import {
  registerNarration,
  unregisterNarration,
  setNarrationSpeakMode,
  getNarration,
} from '@/services/narration/speakMode';
import { stopUnitHighlightWatch, watchUnitHighlight } from '@/services/narration/highlight';
import type { NarrationUnit } from '@/services/narration';

interface SectionContent {
  index?: number;
  doc?: Document;
}

export const useNarration = ({ bookKey }: { bookKey: string }) => {
  const { appService } = useEnv();
  const getBookData = useBookDataStore((s) => s.getBookData);
  const getView = useReaderStore((s) => s.getView);
  const foliateView = useReaderStore((s) => s.viewStates[bookKey]?.view);
  const controllerRef = useRef<NarrationController | null>(null);
  // The currently spoken unit is tracked independently of the visible page:
  // narration never forces a page turn. The reader offers a return plate when
  // the user has moved somewhere else.
  const lastUnitRef = useRef<NarrationUnit | null>(null);
  const [narratorPage, setNarratorPage] = useState<number | null>(null);
  const [visiblePage, setVisiblePage] = useState<number | null>(
    (getBookProgress(bookKey)?.index ?? 0) + 1,
  );
  // Set by the session-lifecycle effect; invoked by the settings effect to
  // hot-swap provider/voice mid-session without losing the reader's place.
  const rebuildRef = useRef<(() => Promise<void>) | null>(null);
  const relocateTimerRef = useRef<number | null>(null);
  const [available, setAvailable] = useState(false);

  const highlightUnit = useCallback(
    (unit: NarrationUnit) => {
      lastUnitRef.current = unit;
      setNarratorPage(unit.page ?? null);
      const view = getView(bookKey);
      const contents = (view?.renderer?.getContents?.() ?? []) as SectionContent[];
      const controller = controllerRef.current;
      if (!controller) return;
      // Stop stale watchers before underlining the current unit. The watcher
      // re-applies after zoom/text-layer rebuilds, including when the user
      // leaves this page and later comes back.
      for (const c of contents) if (c.doc) stopUnitHighlightWatch(c.doc);
      const target = contents.find((c) => c.index === (unit.page ?? 0) - 1);
      if (target?.doc) {
        watchUnitHighlight(target.doc, controller.md.slice(unit.md_start, unit.md_end));
      }
    },
    [bookKey, getView],
  );

  const onRelocate = useCallback(
    (event: Event) => {
      // Use Foliate's live page, not the rAF-debounced progress store: the
      // return plate must disappear immediately when the user manually comes
      // back to the narrator's page.
      const detail = (event as CustomEvent).detail;
      const index = detail?.section?.current ?? detail?.index;
      if (typeof index === 'number') {
        setVisiblePage(index + 1);
        console.info('narration: visible page', index + 1, 'narrator', lastUnitRef.current?.page);
      }
      const unit = lastUnitRef.current;
      if (relocateTimerRef.current !== null) window.clearTimeout(relocateTimerRef.current);
      relocateTimerRef.current = unit
        ? window.setTimeout(() => {
            relocateTimerRef.current = null;
            if (lastUnitRef.current === unit) highlightUnit(unit);
          }, 120)
        : null;
    },
    [highlightUnit],
  );

  // Subscribe only when Foliate actually exists. The old lifecycle attached
  // once at narration-load time; if the view was not ready, visiblePage stayed
  // stale forever and the return plate never dismissed itself.
  useEffect(() => {
    if (!available || !foliateView) return;
    // The view already forwards the renderer's relocate event. Listening to
    // both sources scheduled every highlight pass twice.
    foliateView.addEventListener('relocate', onRelocate);
    return () => {
      foliateView.removeEventListener('relocate', onRelocate);
      if (relocateTimerRef.current !== null) {
        window.clearTimeout(relocateTimerRef.current);
        relocateTimerRef.current = null;
      }
    };
  }, [available, foliateView, onRelocate]);

  // ── session lifecycle ─────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    const book = getBookData(bookKey)?.book;
    if (!appService || !book) return;
    const initialIndex = getBookProgress(bookKey)?.index;
    if (typeof initialIndex === 'number') setVisiblePage(initialIndex + 1);

    const onUnitChange = (e: Event) => {
      const unit = (e as CustomEvent<{ unit: NarrationUnit | null }>).detail?.unit;
      if (!unit?.page) return;
      console.info('narration: unit', unit.unit, 'page', unit.page, unit.kind);
      highlightUnit(unit);
    };

    const onEnded = () => {
      setNarrationSpeakMode(bookKey, false);
      if (relocateTimerRef.current !== null) {
        window.clearTimeout(relocateTimerRef.current);
        relocateTimerRef.current = null;
      }
      lastUnitRef.current = null;
      setNarratorPage(null);
      const view = getView(bookKey);
      const contents = (view?.renderer?.getContents?.() ?? []) as SectionContent[];
      for (const c of contents) if (c.doc) stopUnitHighlightWatch(c.doc);
    };

    (async () => {
      // UX spec D: audio survives leaving the reader. If this book already
      // has a live session (user browsed to the library and back), ADOPT it
      // instead of loading a second one — two controllers would double-play.
      const existing = getNarration(bookKey);
      if (existing?.controller.active) {
        controllerRef.current = existing.controller;
        existing.controller.addEventListener('unit-change', onUnitChange);
        existing.controller.addEventListener('book-ended', onEnded);
        existing.controller.addEventListener('stopped', onEnded);
        const currentUnit = existing.controller.player.currentUnit;
        if (currentUnit) highlightUnit(currentUnit);
        setAvailable(true);
        console.info('narration: adopted live session');
        return;
      }
      const controller = await NarrationController.load(appService, book).catch((e) => {
        console.warn('narration: session load failed', e);
        return null;
      });
      if (cancelled || !controller) return;
      controllerRef.current = controller;
      controller.addEventListener('unit-change', onUnitChange);
      controller.addEventListener('book-ended', onEnded);
      controller.addEventListener('stopped', onEnded);
      registerNarration(bookKey, { controller, speakMode: false });
      setAvailable(true);
      console.info('narration: session ready —', controller.units.length, 'units');
      // Test/demo hook: lets the e2e harness await narration readiness.
      (window as unknown as Record<string, unknown>)['__palimpsestNarrationReady'] = bookKey;
      // Test/demo hook: direct controller access for acceptance probes.
      (window as unknown as Record<string, unknown>)['__palimpsestNarration'] = controller;
    })();

    // Hot-swap the voice/provider mid-session (settings → Narration). The
    // provider is baked in at load time, so a change means tear down +
    // reload — but the reader's place and play state carry over.
    rebuildRef.current = async () => {
      const old = controllerRef.current;
      if (!old) return;
      const currentUnit = old.player.currentUnit;
      const unitIdx = currentUnit ? old.units.findIndex((u) => u.unit === currentUnit.unit) : -1;
      const wasPlaying = old.playing;
      const wasPaused = old.paused;
      old.stop();
      unregisterNarration(bookKey);
      controllerRef.current = null;
      const controller = await NarrationController.load(appService, book).catch((e) => {
        console.warn('narration: session reload failed', e);
        return null;
      });
      if (cancelled || !controller) {
        setAvailable(false);
        return;
      }
      controllerRef.current = controller;
      controller.addEventListener('unit-change', onUnitChange);
      controller.addEventListener('book-ended', onEnded);
      controller.addEventListener('stopped', onEnded);
      registerNarration(bookKey, { controller, speakMode: false });
      (window as unknown as Record<string, unknown>)['__palimpsestNarration'] = controller;
      console.info('narration: session rebuilt with new voice settings');
      if (unitIdx >= 0 && (wasPlaying || wasPaused)) {
        setNarrationSpeakMode(bookKey, true);
        await controller.player.playFrom(unitIdx).catch(() => undefined);
        if (wasPaused) controller.player.pause();
      }
    };

    return () => {
      cancelled = true;
      rebuildRef.current = null;
      // UX spec D: leaving the reader never stops audio. A playing/paused
      // session stays registered (the library MiniPlayer surfaces it);
      // re-entry adopts it above. Only a stopped session is released.
      const controller = controllerRef.current;
      if (controller?.active) {
        controller.removeEventListener('unit-change', onUnitChange);
        controller.removeEventListener('book-ended', onEnded);
        controller.removeEventListener('stopped', onEnded);
      } else {
        unregisterNarration(bookKey);
        controllerRef.current?.stop();
      }
      controllerRef.current = null;
      setAvailable(false);
    };
  }, [bookKey, appService, getBookData, getView]);

  // ── live settings: Fish voice/model hot-swap; provider changes rebuild ────
  useEffect(() => {
    if (!available) return undefined;
    return useNarrationSettings.subscribe((state, prev) => {
      const controller = controllerRef.current;
      if (!controller) return;
      if (state.rate !== prev.rate) controller.player.setRate(state.rate);
      // Fish voice/model pick: update the selection IMMEDIATELY on the live
      // provider (cancel stale synthesis, restart the current unit with the
      // new voice once its audio arrives). No controller rebuild, no
      // provider re-init, no voice-list refetch — the library is cached.
      const fishPickChanged =
        state.fishAudioVoiceId !== prev.fishAudioVoiceId ||
        state.fishAudioModel !== prev.fishAudioModel;
      if (
        fishPickChanged &&
        state.provider === 'fish-audio' &&
        prev.provider === 'fish-audio' &&
        state.fishAudioApiKey === prev.fishAudioApiKey &&
        controller.applyFishVoice(state.fishAudioVoiceId, state.fishAudioModel)
      ) {
        return;
      }
      const voiceFieldsChanged =
        state.provider !== prev.provider ||
        state.qwenVoiceId !== prev.qwenVoiceId ||
        state.elevenlabsApiKey !== prev.elevenlabsApiKey ||
        state.elevenlabsVoiceId !== prev.elevenlabsVoiceId ||
        state.elevenlabsTier !== prev.elevenlabsTier ||
        state.edgeVoiceId !== prev.edgeVoiceId ||
        state.fishAudioApiKey !== prev.fishAudioApiKey ||
        fishPickChanged;
      if (voiceFieldsChanged) void rebuildRef.current?.();
    });
  }, [available]);

  // ── click-to-speak ────────────────────────────────────────────────────────
  useEffect(() => {
    if (!available) return;
    const onMessage = (e: MessageEvent) => {
      const data = e.data as {
        type?: string;
        bookKey?: string;
        page?: number;
        word?: string;
        context?: string;
      };
      if (data?.type !== 'narration-word-click' || data.bookKey !== bookKey) return;
      const controller = controllerRef.current;
      if (!controller || !data.page || !data.word) return;
      setNarrationSpeakMode(bookKey, true);
      console.info('narration: click-to-speak — page', data.page, JSON.stringify(data.word));
      void controller.startFromWord(data.page, data.word, data.context);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [bookKey, available]);

  // Keyboard controls (plan §5) route through the app's unified shortcut
  // layer: Space → onTTSPlayPause → tts-toggle-play (delegated to narration
  // in useTTSControl); arrows → goLeft/goRight in useBookShortcuts (narration
  // sentence skip while a session is active). Covers window and iframe keys.

  const jumpToNarration = () => {
    const page = lastUnitRef.current?.page;
    if (!page) return;
    Promise.resolve(getView(bookKey)?.goTo(page - 1))
      .then(() => {
        // Same-spread goTo may emit no relocate. Reconcile explicitly so the
        // return plate disappears even when the target was already visible.
        setVisiblePage(page);
      })
      .catch((error) => console.warn('narration: return-to-speaker failed', error));
  };

  return {
    narrationAvailable: available,
    narrationController: controllerRef.current,
    narratorPage,
    visiblePage,
    jumpToNarration,
  };
};
