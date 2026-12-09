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
import './bookChat.css';

interface ChatMessage {
  id: string;
  role: 'user' | 'professor' | 'error';
  text: string;
}

interface BookSource {
  md: string;
  manifest: HpubManifest;
}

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
    try {
      return JSON.parse(localStorage.getItem(`palimpsest-book-chat:${bookKey}`) ?? '[]');
    } catch {
      return [];
    }
  });
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const sourceRef = useRef<Promise<BookSource> | null>(null);
  const requestRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const idRef = useRef(0);

  useEffect(() => {
    try {
      localStorage.setItem(`palimpsest-book-chat:${bookKey}`, JSON.stringify(messages.slice(-60)));
    } catch {
      // Private-mode storage failures must not break reading or chat.
    }
  }, [bookKey, messages]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, busy]);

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

  const send = async () => {
    const question = draft.trim();
    if (!question || busy) return;
    const request = ++requestRef.current;
    setDraft('');
    setBusy(true);
    setMessages((current) => [
      ...current,
      { id: `u-${++idRef.current}`, role: 'user', text: question },
    ]);
    try {
      const source = await loadSource();
      const progress = useReaderStore.getState().getProgress(bookKey);
      const passages = retrieveBookPassages(
        source.md,
        source.manifest,
        question,
        progress?.page ?? 1,
      );
      const answer = await new Promise<string>((resolve, reject) => {
        askProfessorFromUI(bookKey, question, {
          system: PROFESSOR_SYSTEM_PROMPT + buildBookChatContext(passages),
          silent: true,
          textOnly: true,
          onAnswer: (text) => resolve(text.trim()),
          onError: reject,
        });
      });
      if (request !== requestRef.current) return;
      setMessages((current) => [
        ...current,
        { id: `p-${++idRef.current}`, role: 'professor', text: answer },
      ]);
    } catch (error) {
      if (request !== requestRef.current) return;
      const preparing =
        (error instanceof Error && error.message === 'book-unavailable') ||
        error instanceof SyntaxError;
      setMessages((current) => [
        ...current,
        {
          id: `e-${++idRef.current}`,
          role: 'error',
          text: preparing
            ? _(
                "This book's text is still being prepared. Try again once it has finished importing.",
              )
            : _(
                'The professor could not answer. Check the AI connection in Settings → Integrations, then try again.',
              ),
        },
      ]);
    } finally {
      if (request === requestRef.current) setBusy(false);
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
                {message.role === 'user'
                  ? _('YOU')
                  : message.role === 'error'
                    ? _('NOTE')
                    : _('THE BOOK')}
              </span>
              <div className='book-chat-body'>
                {message.role === 'professor' ? <BookChatText text={message.text} /> : message.text}
              </div>
            </div>
          ))
        )}
        {busy && <p className='book-chat-reading'>{_('Reading the relevant passages…')}</p>}
      </div>
      <div className='book-chat-composer'>
        <textarea
          value={draft}
          rows={2}
          aria-label={_('Ask the book a question')}
          placeholder={_('Ask about anything in this book…')}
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
          aria-label={_('Send')}
          disabled={!draft.trim() || busy}
          onClick={() => void send()}
        >
          <PiPaperPlaneRight size={16} />
        </button>
      </div>
    </div>
  );
};

export default BookChat;
