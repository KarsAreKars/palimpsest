'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import { PiPaperPlaneRight } from 'react-icons/pi';
import { useTranslation } from '@/hooks/useTranslation';
import { useEnv } from '@/context/EnvContext';
import { useBookDataStore } from '@/store/bookDataStore';
import { useReaderStore } from '@/store/readerStore';
import { getDir } from '@/utils/book';
import { getNarration } from '@/services/narration/speakMode';
import type { HpubManifest } from '@/services/narration/script';
import { PROFESSOR_SYSTEM_PROMPT } from '@/services/professor/prompt';
import {
  buildBookChatContext,
  normalizeBookChatMath,
  retrieveBookPassages,
} from '@/services/professor/bookChat';
import { askProfessorFromUI } from '@/services/professor/askBridge';
import {
  buildRecognitionPrompt,
  getRecognitionState,
  getRecognitionThread,
  RECOGNITION_SYSTEM_ADDENDUM,
  type RecognitionChatMessage,
  type RecognitionStage,
} from '@/services/professor/recognition';
import './bookChat.css';

interface ChatMessage extends RecognitionChatMessage {
  /** When the turn was sent/received; kept so a restored chat reads as history. */
  at?: number;
}

interface BookSource {
  md: string;
  manifest: HpubManifest;
}

/**
 * Chat history lives in the book's own folder (`books/<hash>/chat.json`),
 * next to notes and progress — so it survives cache wipes, reinstalls and
 * the kill→wipe→install delivery loop. localStorage is only the instant-open
 * cache; any older localStorage-only history is migrated into the file on
 * first load so nothing written before this change is lost.
 */
const CHAT_FILE = 'chat.json';
const CHAT_CACHE_PREFIX = 'palimpsest-book-chat:';
const MAX_SAVED_MESSAGES = 200;

const parseMessages = (raw: string | null | undefined): ChatMessage[] => {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (m): m is ChatMessage =>
        !!m && typeof m === 'object' && typeof m.id === 'string' && typeof m.text === 'string',
    );
  } catch {
    return [];
  }
};

/** Ids must be unique across sessions, not just within one mount: a remount
 *  used to restart at `u-1` and collide with restored history. */
const newId = (prefix: 'u' | 'p' | 'e' | 'r'): string =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export const BookChatText: React.FC<{ text: string }> = ({ text }) => (
  <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}>
    {normalizeBookChatMath(text)}
  </ReactMarkdown>
);

const asText = (value: string | ArrayBuffer): string =>
  typeof value === 'string' ? value : new TextDecoder().decode(value);

const BookChat: React.FC<{ bookKey: string }> = ({ bookKey }) => {
  const _ = useTranslation();
  const { appService } = useEnv();
  const getBookData = useBookDataStore((s) => s.getBookData);
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    // Instant open from cache; the authoritative file load below reconciles.
    return parseMessages(localStorage.getItem(`${CHAT_CACHE_PREFIX}${bookKey}`));
  });
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const sourceRef = useRef<Promise<BookSource> | null>(null);
  const requestRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const loadedRef = useRef(false);
  const hydratedRef = useRef(false);
  const latestMessagesRef = useRef(messages);
  latestMessagesRef.current = messages;

  // Authoritative load: read the book folder, merge with the cache (newest
  // wins per message id), and write the merged history back so the cache and
  // the file converge. Runs once per mount.
  useEffect(() => {
    if (loadedRef.current) return;
    loadedRef.current = true;
    let alive = true;
    const book = getBookData(bookKey)?.book;
    const dir = book ? getDir(book) : null;
    const cached = parseMessages(localStorage.getItem(`${CHAT_CACHE_PREFIX}${bookKey}`));
    void (async () => {
      if (!appService || !dir) {
        hydratedRef.current = true;
        return;
      }
      try {
        const raw = await appService.readFile(`${dir}/${CHAT_FILE}`, 'Books', 'text');
        const fromFile = parseMessages(asText(raw));
        if (!alive) return;
        // Merge against the live state: the user may have sent messages while
        // the authoritative file was still being read.
        setMessages((current) => {
          const byId = new Map<string, ChatMessage>();
          for (const m of [...fromFile, ...cached, ...current]) byId.set(m.id, m);
          return [...byId.values()].slice(-MAX_SAVED_MESSAGES);
        });
      } catch {
        // No chat file yet (first ever chat, or import still running) — the
        // cache stands on its own until the first save creates the file.
      } finally {
        if (alive) hydratedRef.current = true;
      }
    })();
    return () => {
      alive = false;
    };
  }, [appService, bookKey, getBookData]);

  // Persist: cache immediately for instant reopen; debounce the file write so
  // a fast conversation does not hammer disk on every keystroke-level update.
  useEffect(() => {
    try {
      localStorage.setItem(
        `${CHAT_CACHE_PREFIX}${bookKey}`,
        JSON.stringify(messages.slice(-MAX_SAVED_MESSAGES)),
      );
    } catch {
      // Private-mode storage failures must not break reading or chat.
    }
    const book = getBookData(bookKey)?.book;
    const dir = book ? getDir(book) : null;
    if (!appService || !dir || !hydratedRef.current) return;
    const handle = window.setTimeout(() => {
      void appService
        .writeFile(
          `${dir}/${CHAT_FILE}`,
          'Books',
          JSON.stringify(messages.slice(-MAX_SAVED_MESSAGES)),
        )
        .catch(() => {
          // Disk failures are non-fatal: the cache still holds this session.
        });
    }, 400);
    return () => window.clearTimeout(handle);
  }, [appService, bookKey, getBookData, messages]);

  // Flush the latest turns on unmount/page hide, but only after hydration;
  // otherwise an early close could overwrite the authoritative file with an
  // empty pre-hydration snapshot.
  useEffect(() => {
    const flush = () => {
      if (!hydratedRef.current || !appService) return;
      const book = getBookData(bookKey)?.book;
      const dir = book ? getDir(book) : null;
      if (!dir) return;
      void appService
        .writeFile(
          `${dir}/${CHAT_FILE}`,
          'Books',
          JSON.stringify(latestMessagesRef.current.slice(-MAX_SAVED_MESSAGES)),
        )
        .catch(() => undefined);
    };
    window.addEventListener('pagehide', flush);
    return () => {
      flush();
      window.removeEventListener('pagehide', flush);
    };
  }, [appService, bookKey, getBookData]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, busy]);

  useEffect(
    () => () => {
      // askProfessorFromUI has no abort channel; invalidating the request makes
      // every late completion inert after this chat surface unmounts.
      requestRef.current += 1;
    },
    [],
  );

  const loadSource = useCallback((): Promise<BookSource> => {
    if (sourceRef.current) return sourceRef.current;
    sourceRef.current = (async () => {
      const live = getNarration(bookKey)?.controller;
      if (live?.md && live.manifest) return { md: live.md, manifest: live.manifest };
      const book = getBookData(bookKey)?.book;
      if (!appService || !book) throw new Error('book-unavailable');
      const dir = getDir(book);
      try {
        const [md, rawManifest] = await Promise.all([
          appService.readFile(`${dir}/content.md`, 'Books', 'text'),
          appService.readFile(`${dir}/manifest.json`, 'Books', 'text'),
        ]);
        return { md: asText(md), manifest: JSON.parse(asText(rawManifest)) as HpubManifest };
      } catch {
        throw new Error('book-unavailable');
      }
    })();
    sourceRef.current.catch(() => {
      sourceRef.current = null; // a later send can retry after import finishes
    });
    return sourceRef.current;
  }, [appService, bookKey, getBookData]);

  const recognitionState = getRecognitionState(messages);
  const activeRecognition =
    recognitionState?.status === 'awaiting-learner' ||
    recognitionState?.status === 'awaiting-professor'
      ? recognitionState
      : null;

  const retrieve = async (query: string) => {
    const source = await loadSource();
    const progress = useReaderStore.getState().getProgress(bookKey);
    return retrieveBookPassages(source.md, source.manifest, query, progress?.page ?? 1);
  };

  const ask = async (
    question: string,
    passages: ReturnType<typeof retrieveBookPassages>,
    recognition = false,
  ) =>
    new Promise<string>((resolve, reject) => {
      askProfessorFromUI(bookKey, question, {
        system:
          PROFESSOR_SYSTEM_PROMPT +
          buildBookChatContext(passages) +
          (recognition ? RECOGNITION_SYSTEM_ADDENDUM : ''),
        silent: true,
        textOnly: true,
        onAnswer: (text) => resolve(text.trim()),
        onError: reject,
      });
    });

  const appendFailure = (error: unknown, deepening = false) => {
    const preparing =
      (error instanceof Error && error.message === 'book-unavailable') ||
      error instanceof SyntaxError;
    setMessages((current) => [
      ...current,
      {
        id: newId('e'),
        role: 'error',
        at: Date.now(),
        text: preparing
          ? _("This book's text is still being prepared. Try again once it has finished importing.")
          : deepening
            ? _(
                'Deepen paused. Check the AI connection in Settings → Integrations, then resume or choose Deepen again.',
              )
            : _(
                'The professor could not answer. Check the AI connection in Settings → Integrations, then try again.',
              ),
      },
    ]);
  };

  /** Generate one professor stage from the durable message log. The returned
   *  local history lets distinction → transfer advance without waiting for a
   *  React render, while requestRef rejects every late completion. */
  const requestRecognition = async (
    request: number,
    loopId: string,
    stage: RecognitionStage,
    history: ChatMessage[],
  ): Promise<ChatMessage[]> => {
    const thread = getRecognitionThread(history, loopId);
    if (!thread || thread.stage !== stage || thread.status !== 'awaiting-professor') {
      throw new Error('recognition-unavailable');
    }
    const passages = await retrieve(`${thread.sourceQuestion}\n${thread.prediction}`);
    if (request !== requestRef.current) return history;
    const answer = await ask(buildRecognitionPrompt(thread, stage), passages, true);
    if (request !== requestRef.current) return history;
    const message: ChatMessage = {
      id: newId('p'),
      role: 'professor',
      text: answer,
      at: Date.now(),
      recognition: {
        loopId,
        sourceId: thread.sourceId,
        sourceQuestion: thread.sourceQuestion,
        stage,
      },
    };
    setMessages((current) => [...current, message]);
    return [...history, message];
  };

  const advanceRecognition = async (
    request: number,
    loopId: string,
    stage: RecognitionStage,
    history: ChatMessage[],
  ) => {
    const nextHistory = await requestRecognition(request, loopId, stage, history);
    // Distinction and transfer are separate professor stages, but no learner
    // response belongs between them, so a successful distinction flows on.
    if (stage === 'distinction' && request === requestRef.current) {
      await requestRecognition(request, loopId, 'transfer', nextHistory);
    }
  };

  const deepen = async (sourceMessage: ChatMessage) => {
    if (busy || activeRecognition || sourceMessage.role !== 'professor') return;
    const sourceIndex = messages.findIndex((message) => message.id === sourceMessage.id);
    let sourceQuestion = '';
    for (let index = sourceIndex - 1; index >= 0; index -= 1) {
      const candidate = messages[index]!;
      if (candidate.role === 'user' && !candidate.recognition) {
        sourceQuestion = candidate.text;
        break;
      }
    }
    const loopId = newId('r');
    const request = ++requestRef.current;
    setBusy(true);
    try {
      const passages = await retrieve(sourceQuestion || sourceMessage.text);
      if (request !== requestRef.current) return;
      const answer = await ask(
        buildRecognitionPrompt(
          {
            sourceQuestion,
            sourceAnswer: sourceMessage.text,
            prediction: '',
            distinction: '',
            transferPrompt: '',
            transferAnswer: '',
          },
          'prediction',
        ),
        passages,
        true,
      );
      if (request !== requestRef.current) return;
      setMessages((current) => [
        ...current,
        {
          id: newId('p'),
          role: 'professor',
          text: answer,
          at: Date.now(),
          recognition: {
            loopId,
            sourceId: sourceMessage.id,
            sourceQuestion,
            stage: 'prediction',
          },
        },
      ]);
    } catch (error) {
      if (request !== requestRef.current) return;
      appendFailure(error, true);
    } finally {
      if (request === requestRef.current) setBusy(false);
    }
  };

  const resumeRecognition = async () => {
    if (busy || recognitionState?.status !== 'awaiting-professor') return;
    const request = ++requestRef.current;
    setBusy(true);
    try {
      await advanceRecognition(request, recognitionState.loopId, recognitionState.stage, messages);
    } catch (error) {
      if (request !== requestRef.current) return;
      appendFailure(error, true);
    } finally {
      if (request === requestRef.current) setBusy(false);
    }
  };

  const cancel = () => {
    requestRef.current += 1;
    setBusy(false);
    if (!activeRecognition) return;
    setMessages((current) => [
      ...current,
      {
        id: newId('e'),
        role: 'error',
        at: Date.now(),
        text: _('Deepen ended. The source answer and your attempts remain in this history.'),
        recognition: {
          loopId: activeRecognition.loopId,
          sourceId: activeRecognition.sourceId,
          sourceQuestion: activeRecognition.sourceQuestion,
          stage: activeRecognition.stage,
          status: 'cancelled',
        },
      },
    ]);
  };

  const send = async () => {
    const question = draft.trim();
    if (!question || busy || recognitionState?.status === 'awaiting-professor') return;
    const responding = recognitionState?.status === 'awaiting-learner' ? recognitionState : null;
    const request = ++requestRef.current;
    const userMessage: ChatMessage = {
      id: newId('u'),
      role: 'user',
      text: question,
      at: Date.now(),
      ...(responding
        ? {
            recognition: {
              loopId: responding.loopId,
              sourceId: responding.sourceId,
              sourceQuestion: responding.sourceQuestion,
              stage: responding.stage,
            },
          }
        : {}),
    };
    const history = [...messages, userMessage];
    setDraft('');
    setBusy(true);
    setMessages((current) => [...current, userMessage]);
    try {
      if (responding) {
        const nextStage = responding.stage === 'prediction' ? 'distinction' : 'summary';
        await advanceRecognition(request, responding.loopId, nextStage, history);
      } else {
        const passages = await retrieve(question);
        if (request !== requestRef.current) return;
        const answer = await ask(question, passages);
        if (request !== requestRef.current) return;
        setMessages((current) => [
          ...current,
          { id: newId('p'), role: 'professor', text: answer, at: Date.now() },
        ]);
      }
    } catch (error) {
      if (request !== requestRef.current) return;
      appendFailure(error, responding !== null);
    } finally {
      if (request === requestRef.current) setBusy(false);
    }
  };

  const stageLabel = (stage: RecognitionStage): string => {
    switch (stage) {
      case 'prediction':
        return _('Current model');
      case 'distinction':
        return _('Evidence & distinction');
      case 'transfer':
        return _('Fresh application');
      case 'summary':
        return _('Capability summary');
    }
  };

  return (
    <div className='book-chat'>
      <div className='book-chat-scroll' ref={scrollRef} aria-live='polite'>
        {messages.length === 0 ? (
          <div className='book-chat-empty'>
            <p className='book-chat-title'>{_('Ask the book')}</p>
            <p>{_('Answers come from relevant passages in this book, with page citations.')}</p>
          </div>
        ) : (
          messages.map((message) => (
            <div key={message.id} className={`book-chat-turn book-chat-${message.role}`}>
              <span className='book-chat-byline'>
                {message.recognition && message.recognition.status !== 'cancelled'
                  ? `${message.role === 'user' ? _('YOU') : _('DEEPEN')} · ${stageLabel(message.recognition.stage)}`
                  : message.role === 'user'
                    ? _('YOU')
                    : message.role === 'error'
                      ? _('NOTE')
                      : _('THE BOOK')}
              </span>
              <div className='book-chat-body'>
                {message.role === 'professor' ? <BookChatText text={message.text} /> : message.text}
              </div>
              {message.role === 'professor' && !message.recognition && (
                <button
                  type='button'
                  className='book-chat-deepen'
                  disabled={busy || activeRecognition !== null}
                  onClick={() => void deepen(message)}
                >
                  {_('Deepen')}
                </button>
              )}
            </div>
          ))
        )}
        {busy && (
          <div className='book-chat-reading'>
            <span>
              {activeRecognition
                ? `${_('Deepen')} · ${stageLabel(activeRecognition.stage)}…`
                : _('Reading the relevant passages…')}
            </span>
            {!activeRecognition && (
              <button type='button' onClick={cancel}>
                {_('Cancel')}
              </button>
            )}
          </div>
        )}
      </div>
      {activeRecognition && (
        <div className='book-chat-recognition-status'>
          <span>
            {_('Deepen')} · {stageLabel(activeRecognition.stage)}
          </span>
          <div>
            {activeRecognition.status === 'awaiting-professor' && !busy && (
              <button type='button' onClick={() => void resumeRecognition()}>
                {_('Resume')}
              </button>
            )}
            <button type='button' onClick={cancel}>
              {_('Cancel')}
            </button>
          </div>
        </div>
      )}
      <div className='book-chat-composer'>
        <textarea
          value={draft}
          rows={2}
          aria-label={_('Ask the book a question')}
          disabled={recognitionState?.status === 'awaiting-professor'}
          placeholder={
            activeRecognition?.status === 'awaiting-learner'
              ? activeRecognition.stage === 'prediction'
                ? _('State your current model and a prediction…')
                : _('Try the fresh application unaided…')
              : recognitionState?.status === 'awaiting-professor'
                ? _('Resume or cancel Deepen to continue…')
                : _('Ask about anything in this book…')
          }
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              void send();
            }
          }}
        />
        <button
          type='button'
          className='book-chat-send'
          aria-label={_('Send')}
          disabled={!draft.trim() || busy || recognitionState?.status === 'awaiting-professor'}
          onClick={() => void send()}
        >
          <PiPaperPlaneRight size={16} />
        </button>
      </div>
    </div>
  );
};

export default BookChat;
