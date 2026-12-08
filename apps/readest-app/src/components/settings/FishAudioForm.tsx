import './settings.css';
import React, { useEffect, useState } from 'react';
import { PiCheckCircle, PiSpinner, PiWarningCircle } from 'react-icons/pi';
import { useTranslation } from '@/hooks/useTranslation';
import { useNarrationSettings } from '@/services/narration/settings';
import { getAIFetch } from '@/services/ai/utils/httpFetch';
import {
  FishAudioProvider,
  FISH_AUDIO_MODELS,
  type FishAudioModel,
} from '@/services/tts/providers/fishAudio';
import type { TTSVoice } from '@/services/tts/types';
import SubPageHeader from './SubPageHeader';
import { BoxedList } from './primitives';

const FishAudioForm: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const _ = useTranslation();
  const settings = useNarrationSettings();
  const [keyDraft, setKeyDraft] = useState(settings.fishAudioApiKey);
  const [voices, setVoices] = useState<TTSVoice[]>([]);
  const [status, setStatus] = useState<'idle' | 'checking' | 'ok' | 'bad'>('idle');
  const [error, setError] = useState('');

  const connect = async (key: string, activate: boolean) => {
    setStatus('checking');
    setError('');
    try {
      const provider = new FishAudioProvider({
        apiKey: key,
        model: settings.fishAudioModel,
        fetchImpl: getAIFetch(),
      });
      if (!(await provider.init())) throw new Error(_('Fish Audio did not accept this key.'));
      const voiceList = await provider.getAllVoices();
      setVoices(voiceList);
      settings.setFishAudioApiKey(key);
      if (!voiceList.some((v) => v.id === settings.fishAudioVoiceId)) {
        settings.setFishAudioVoiceId(voiceList[0]?.id ?? null);
      }
      if (activate) settings.setProvider('fish-audio');
      setStatus('ok');
    } catch (e) {
      setStatus('bad');
      setVoices([]);
      setError(e instanceof Error ? e.message : _('Could not reach Fish Audio.'));
    }
  };

  useEffect(() => {
    if (settings.fishAudioApiKey) void connect(settings.fishAudioApiKey, false);
    // Only restore on mount; subsequent connections are explicit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const modelLabels: Record<FishAudioModel, string> = {
    's2.1-pro-free': _('Free — works without prepaid API credit'),
    's2.1-pro': _('S2.1 Pro — paid API credit'),
    's2-pro': _('S2 Pro — paid API credit'),
    's3-pro': _('S3 Pro — latest, paid API credit'),
  };

  return (
    <div className='w-full space-y-6'>
      <SubPageHeader
        parentLabel={_('Integrations')}
        currentLabel={_('Fish Audio voice')}
        description={_('Fish Audio voices for the narrator. Audio is cached on this device.')}
        onBack={onBack}
      />

      <BoxedList title={_('API key')}>
        <div className='flex flex-col gap-2 py-3 pe-4'>
          <div className='flex w-full items-center gap-2'>
            <input
              type='password'
              className='paper-field w-full'
              placeholder='sk-fish-…'
              aria-label={_('Fish Audio API key')}
              value={keyDraft}
              onChange={(e) => {
                setKeyDraft(e.target.value);
                setStatus('idle');
              }}
            />
            <button
              type='button'
              className='stamp-btn settings-btn-sm shrink-0'
              disabled={!keyDraft.trim() || status === 'checking'}
              onClick={() => void connect(keyDraft.trim(), true)}
            >
              {status === 'checking' ? <PiSpinner className='size-4 animate-spin' /> : _('Connect')}
            </button>
          </div>
          {status === 'ok' && (
            <span className='settings-success flex items-center gap-1 text-sm'>
              <PiCheckCircle className='size-4 shrink-0' />
              {_('Connected — Fish Audio is ready to narrate.')}
            </span>
          )}
          {status === 'bad' && (
            <span className='text-stamp flex items-center gap-1 text-sm'>
              <PiWarningCircle className='size-4 shrink-0' />
              {error || _('Could not connect. Check the key and your connection.')}
            </span>
          )}
          <span className='text-mutedink text-xs'>
            {_(
              'Stored locally on this device. Re-listening uses cached audio and does not re-bill.',
            )}
          </span>
        </div>
      </BoxedList>

      <BoxedList title={_('Model')}>
        <div className='py-3 pe-4'>
          <select
            className='settings-select bg-paper text-ink w-full'
            value={settings.fishAudioModel}
            onChange={(e) => settings.setFishAudioModel(e.target.value as FishAudioModel)}
            aria-label={_('Fish Audio model')}
          >
            {FISH_AUDIO_MODELS.map((model) => (
              <option key={model} value={model}>
                {modelLabels[model]}
              </option>
            ))}
          </select>
          <p className='text-mutedink mt-2 text-xs'>
            {_(
              'Paid models require Fish Audio API credit, which is separate from subscription credits.',
            )}
          </p>
        </div>
      </BoxedList>

      {voices.length > 0 && (
        <BoxedList title={_('Voice')}>
          <div className='py-3 pe-4'>
            <select
              className='settings-select bg-paper text-ink w-full'
              value={settings.fishAudioVoiceId ?? ''}
              onChange={(e) => settings.setFishAudioVoiceId(e.target.value || null)}
              aria-label={_('Fish Audio voice')}
            >
              {voices.map((voice) => (
                <option key={voice.id} value={voice.id}>
                  {voice.name} · {voice.lang}
                </option>
              ))}
            </select>
          </div>
        </BoxedList>
      )}
    </div>
  );
};

export default FishAudioForm;
