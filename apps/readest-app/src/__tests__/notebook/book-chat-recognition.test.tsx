import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  ask: vi.fn(),
  appService: null as null | {
    readFile: ReturnType<typeof vi.fn>;
    writeFile: ReturnType<typeof vi.fn>;
  },
  book: null as null | { hash: string },
}));

vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (value: string) => value }));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ appService: mocks.appService }) }));
vi.mock('@/store/bookDataStore', () => ({
  useBookDataStore: (
    selector: (state: { getBookData: () => { book: { hash: string } } | undefined }) => unknown,
  ) =>
    selector({
      getBookData: () => (mocks.book ? { book: mocks.book } : undefined),
    }),
}));
vi.mock('@/store/readerStore', () => ({
  useReaderStore: { getState: () => ({ getProgress: () => ({ page: 1 }) }) },
}));
vi.mock('@/services/narration/speakMode', () => ({
  getNarration: () => ({
    controller: {
      md: 'Attention scales query-key dot products to control their variance.',
      manifest: {
        format: 'hpub',
        page_count: 1,
        alignment: [{ page: 1, md_char_start: 0, md_char_end: 66 }],
      },
    },
  }),
}));
vi.mock('@/services/professor/askBridge', () => ({ askProfessorFromUI: mocks.ask }));

import BookChat from '@/app/reader/components/notebook/BookChat';

const CACHE_KEY = 'palimpsest-book-chat:book-1';
const values = new Map<string, string>();
const storage = {
  get length() {
    return values.size;
  },
  clear: () => values.clear(),
  getItem: (key: string) => values.get(key) ?? null,
  key: (index: number) => [...values.keys()][index] ?? null,
  removeItem: (key: string) => values.delete(key),
  setItem: (key: string, value: string) => values.set(key, value),
} as Storage;
const sourceTurns = [
  { id: 'u-source', role: 'user', text: 'Why scale attention scores?', at: 1 },
  {
    id: 'p-source',
    role: 'professor',
    text: 'Scaling controls score variance as dimension grows (p. 1).',
    at: 2,
  },
];

type AskOptions = {
  system: string;
  onAnswer: (text: string) => void;
  onError: (message: string) => void;
};

const answerInOrder = (answers: string[]) => {
  mocks.ask.mockImplementation((_bookKey: string, _question: string, options: AskOptions) => {
    const answer = answers[mocks.ask.mock.calls.length - 1] ?? 'Unexpected extra answer';
    queueMicrotask(() => options.onAnswer(answer));
  });
};

const composer = () => screen.getByRole('textbox', { name: 'Ask the book a question' });
const send = (text: string) => {
  fireEvent.change(composer(), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
};

beforeEach(() => {
  vi.stubGlobal('localStorage', storage);
  mocks.appService = null;
  mocks.book = null;
  localStorage.clear();
  localStorage.setItem(CACHE_KEY, JSON.stringify(sourceTurns));
});

afterEach(() => {
  cleanup();
  mocks.ask.mockReset();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('BookChat Deepen integration', () => {
  test('uses the normal composer through every stage, persists metadata, resumes after reload, and leaves direct questions alone', async () => {
    answerInOrder([
      'What is your current model, and what does it predict?',
      'Your model captures large scores; the evidence adds the variance distinction (p. 1).',
      'For a fresh model with doubled dimension, what scaling keeps variance stable?',
      'This response demonstrates transfer to changed dimension; durable mastery is not established.',
      'A direct answer, with no added exercise.',
    ]);
    const view = render(<BookChat bookKey='book-1' />);

    fireEvent.click(screen.getByRole('button', { name: 'Deepen' }));
    expect(await screen.findByText(/What is your current model/)).toBeTruthy();
    expect(mocks.ask).toHaveBeenCalledTimes(1);
    expect(mocks.ask.mock.calls[0]?.[1]).toContain('STAGE 1 — LEARNER PREDICTION');
    expect(mocks.ask.mock.calls[0]?.[2].system).toContain('BOOK CHAT MODE');
    expect(mocks.ask.mock.calls[0]?.[2].system).toContain('MENO RECOGNITION MODE');

    send('I think it stops scores becoming too large.');
    expect(await screen.findByText(/fresh model with doubled dimension/)).toBeTruthy();
    expect(screen.getByText(/evidence adds the variance distinction/)).toBeTruthy();
    expect(mocks.ask).toHaveBeenCalledTimes(3);
    expect(mocks.ask.mock.calls[1]?.[1]).toContain('STAGE 2 — EVIDENCE-BASED DISTINCTION');
    expect(mocks.ask.mock.calls[2]?.[1]).toContain('STAGE 3 — FRESH UNAIDED TRANSFER');

    // The waiting transfer stage is reconstructed only from persisted turns.
    view.unmount();
    render(<BookChat bookKey='book-1' />);
    expect(composer()).toHaveProperty('placeholder', 'Try the fresh application unaided…');
    send('Increase the scale factor so score variance stays stable.');
    expect(await screen.findByText(/durable mastery is not established/)).toBeTruthy();
    expect(mocks.ask).toHaveBeenCalledTimes(4);
    expect(mocks.ask.mock.calls[3]?.[1]).toContain('STAGE 4 — CAPABILITY SUMMARY');

    await waitFor(() => {
      const saved = JSON.parse(localStorage.getItem(CACHE_KEY)!);
      const recognitionTurns = saved.filter(
        (message: { recognition?: unknown }) => message.recognition,
      );
      expect(
        recognitionTurns.map(
          (message: { recognition: { stage: string } }) => message.recognition.stage,
        ),
      ).toEqual(['prediction', 'prediction', 'distinction', 'transfer', 'transfer', 'summary']);
      expect(
        recognitionTurns.every(
          (message: { recognition: { sourceId: string; sourceQuestion: string } }) =>
            message.recognition.sourceId === 'p-source' &&
            message.recognition.sourceQuestion === 'Why scale attention scores?',
        ),
      ).toBe(true);
    });

    send('What does the book say next?');
    expect(await screen.findByText('A direct answer, with no added exercise.')).toBeTruthy();
    expect(mocks.ask).toHaveBeenCalledTimes(5);
    expect(mocks.ask.mock.calls[4]?.[1]).toBe('What does the book say next?');
    expect(mocks.ask.mock.calls[4]?.[1]).not.toContain('MENO RECOGNITION LOOP');
    expect(mocks.ask.mock.calls[4]?.[2].system).toContain('no quizzes');
    expect(mocks.ask.mock.calls[4]?.[2].system).not.toContain('MENO RECOGNITION MODE');
  });

  test('resumes an interrupted professor stage from chat.json and writes later stages back', async () => {
    const metadata = {
      loopId: 'loop-restored',
      sourceId: 'p-source',
      sourceQuestion: 'Why scale attention scores?',
    };
    const restoredTurns = [
      ...sourceTurns,
      {
        id: 'p-prediction',
        role: 'professor',
        text: 'State your current model.',
        recognition: { ...metadata, stage: 'prediction' },
      },
      {
        id: 'u-prediction',
        role: 'user',
        text: 'Scores need controlling.',
        recognition: { ...metadata, stage: 'prediction' },
      },
    ];
    mocks.book = { hash: 'book-hash' };
    mocks.appService = {
      readFile: vi.fn().mockResolvedValue(JSON.stringify(restoredTurns)),
      writeFile: vi.fn().mockResolvedValue(undefined),
    };
    answerInOrder(['Evidence distinction (p. 1).', 'A fresh application.']);
    render(<BookChat bookKey='book-1' />);

    expect(await screen.findByRole('button', { name: 'Resume' })).toBeTruthy();
    expect(composer()).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(await screen.findByText('A fresh application.')).toBeTruthy();
    expect(mocks.ask).toHaveBeenCalledTimes(2);
    expect(mocks.ask.mock.calls[0]?.[1]).toContain('STAGE 2');
    expect(mocks.ask.mock.calls[1]?.[1]).toContain('STAGE 3');

    await waitFor(() => expect(mocks.appService?.writeFile).toHaveBeenCalled());
    const lastWrite = mocks.appService!.writeFile.mock.calls.at(-1)!;
    expect(lastWrite[0]).toBe('book-hash/chat.json');
    const written = JSON.parse(lastWrite[2]);
    expect(written.at(-1).recognition).toMatchObject({
      loopId: 'loop-restored',
      sourceId: 'p-source',
      stage: 'transfer',
    });
  });

  test('cancellation invalidates late professor completions without erasing history', async () => {
    let pending: AskOptions | undefined;
    mocks.ask.mockImplementation((_bookKey: string, _question: string, options: AskOptions) => {
      pending = options;
    });
    render(<BookChat bookKey='book-1' />);
    fireEvent.click(screen.getByRole('button', { name: 'Deepen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await act(async () => pending?.onAnswer('A stale prediction prompt'));
    expect(screen.queryByText('A stale prediction prompt')).toBeNull();
    expect(
      screen.getByText('Scaling controls score variance as dimension grows (p. 1).'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Deepen' })).toHaveProperty('disabled', false);
  });
});
