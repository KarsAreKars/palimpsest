import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  settings: {
    aiSettings: { enabled: false },
    hpubSettings: { extractor: 'marker', glmOcrApiKey: '' },
  },
  saveSettings: vi.fn(),
}));

vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ envConfig: {} }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (value: string) => value }));
vi.mock('@/hooks/useKeyDownActions', () => ({ useKeyDownActions: () => {} }));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: () => ({
    settings: mocks.settings,
    requestedSubPage: null,
    setRequestedSubPage: vi.fn(),
    setSettings: (settings: typeof mocks.settings) => {
      mocks.settings = settings;
    },
    saveSettings: mocks.saveSettings,
  }),
}));
vi.mock('@/services/narration/settings', () => ({
  useNarrationSettings: () => ({
    elevenlabsApiKey: '',
    elevenlabsVoiceId: null,
    fishAudioApiKey: '',
    fishAudioVoiceId: null,
    qwenVoiceId: null,
  }),
}));

import IntegrationsPanel from '@/components/settings/IntegrationsPanel';

describe('IntegrationsPanel HPUB extraction', () => {
  beforeEach(() => {
    mocks.settings = {
      aiSettings: { enabled: false },
      hpubSettings: { extractor: 'marker', glmOcrApiKey: '' },
    };
    mocks.saveSettings.mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  test('defaults to local Marker and saves the explicit hosted choice and Z.ai key', async () => {
    render(<IntegrationsPanel />);
    fireEvent.click(screen.getByRole('button', { name: /PDF text extraction/ }));

    const extractor = screen.getByRole('combobox', { name: 'PDF extraction method' });
    expect((extractor as HTMLSelectElement).value).toBe('marker');
    expect(
      screen.getByText(/Hosted GLM-OCR sends PDF pages off this device to Z\.ai/),
    ).toBeTruthy();
    expect(screen.getByLabelText('Z.ai API key')).toHaveProperty('disabled', true);
    expect(mocks.saveSettings).not.toHaveBeenCalled();

    fireEvent.change(extractor, { target: { value: 'glm-ocr' } });
    await waitFor(() => {
      expect(mocks.saveSettings).toHaveBeenCalledWith(
        {},
        expect.objectContaining({
          hpubSettings: { extractor: 'glm-ocr', glmOcrApiKey: '' },
        }),
      );
    });
    expect(screen.getByText(/Add a Z\.ai API key before importing/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Z.ai API key'), {
      target: { value: 'test-z-ai-key' },
    });
    await waitFor(() => {
      expect(mocks.saveSettings).toHaveBeenCalledWith(
        {},
        expect.objectContaining({
          hpubSettings: { extractor: 'glm-ocr', glmOcrApiKey: 'test-z-ai-key' },
        }),
      );
    });
  });
});
