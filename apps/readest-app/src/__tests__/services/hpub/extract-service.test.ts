import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { AppService } from '@/types/system';
import type { Book } from '@/types/book';
import type { SystemSettings } from '@/types/settings';

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
  settings: {} as SystemSettings,
}));

vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen: mocks.listen }));
vi.mock('@/services/environment', () => ({ isTauriAppPlatform: () => true }));
vi.mock('@/utils/book', () => ({
  getDir: (book: Book) => book.hash,
  getLocalBookFilename: () => 'book.pdf',
}));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: { getState: () => ({ settings: mocks.settings }) },
}));

import { extractionQueue, type HpubExtractionResult } from '@/services/hpub/extractService';

const book = {
  hash: 'book-1',
  format: 'PDF',
  title: 'Test book',
  sourceTitle: 'Test book',
} as Book;

const makeAppService = () =>
  ({
    exists: vi.fn().mockResolvedValue(false),
    readFile: vi.fn(),
    writeFile: vi.fn().mockResolvedValue(undefined),
    resolveFilePath: vi.fn((path: string) => Promise.resolve(`/books/${path}`)),
  }) as unknown as AppService;

const runExtraction = async (appService: AppService): Promise<HpubExtractionResult> => {
  let off = () => {};
  const completed = new Promise<HpubExtractionResult>((resolve) => {
    off = extractionQueue.onResult((_book, result) => resolve(result));
  });
  extractionQueue.enqueue(appService, book);
  try {
    return await completed;
  } finally {
    off();
    // onResult fires just before the terminal extraction.json write.
    await vi.waitFor(() => {
      expect(appService.writeFile).toHaveBeenCalledWith(
        'book-1/extraction.json',
        'Books',
        expect.stringContaining('"status":"error"'),
      );
    });
  }
};

describe('HPUB extraction settings wiring', () => {
  beforeEach(() => {
    mocks.settings = { aiSettings: {} } as SystemSettings;
    mocks.invoke.mockResolvedValue({ status: 'error', detail: 'stop after invocation' });
    mocks.listen.mockResolvedValue(vi.fn());
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  test('uses Marker when HPUB settings are absent', async () => {
    const appService = makeAppService();

    await runExtraction(appService);

    expect(mocks.invoke).toHaveBeenCalledWith(
      'hpub_extract',
      expect.objectContaining({ extractor: 'marker', glmOcrApiKey: '' }),
    );
  });

  test('never passes the Z.ai key to explicit local Marker extraction', async () => {
    mocks.settings.hpubSettings = { extractor: 'marker', glmOcrApiKey: 'not-for-marker' };
    const appService = makeAppService();

    await runExtraction(appService);

    expect(mocks.invoke).toHaveBeenCalledWith(
      'hpub_extract',
      expect.objectContaining({ extractor: 'marker', glmOcrApiKey: '' }),
    );
  });

  test('passes the hosted extractor and Z.ai key only to the Tauri command', async () => {
    const secret = 'test-z-ai-key';
    mocks.settings.hpubSettings = { extractor: 'glm-ocr', glmOcrApiKey: secret };
    const appService = makeAppService();
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await runExtraction(appService);

    expect(mocks.invoke).toHaveBeenCalledWith(
      'hpub_extract',
      expect.objectContaining({ extractor: 'glm-ocr', glmOcrApiKey: secret }),
    );
    for (const call of vi.mocked(appService.writeFile).mock.calls) {
      expect(JSON.stringify(call)).not.toContain(secret);
    }
    for (const call of warning.mock.calls) {
      expect(JSON.stringify(call)).not.toContain(secret);
    }
    warning.mockRestore();
  });

  test('fails before upload with an actionable missing-key message', async () => {
    mocks.settings.hpubSettings = { extractor: 'glm-ocr', glmOcrApiKey: '   ' };
    const appService = makeAppService();
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const result = await runExtraction(appService);

    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(result.detail).toContain('Settings → Integrations → HPUB');
    expect(result.detail).toContain('choose local Marker');
    warning.mockRestore();
  });
});
