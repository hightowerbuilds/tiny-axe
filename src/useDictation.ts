import { requireOptionalNativeModule } from 'expo';
import { useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import type { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import { appendSpeech } from './controls';
import { usePreviewDictation } from './usePreviewDictation';
import type { Phase } from './voice';

const speech = Platform.OS === 'ios'
  ? requireOptionalNativeModule<typeof ExpoSpeechRecognitionModule>('ExpoSpeechRecognition') : null;

export const useDictation = speech ? useAppleDictation : usePreviewDictation;

function useAppleDictation(setDraft: (text: string) => void, report: (message: string) => void) {
  const [phase, setPhase] = useState<Phase>('idle');
  const current = useRef<Phase>('idle');
  const prefix = useRef('');
  const [level, setLevel] = useState(0);
  const onError = useRef(report);
  onError.current = report;

  function change(next: Phase) {
    current.current = next;
    setPhase(next);
    if (next === 'idle') setLevel(0);
  }

  useEffect(() => {
    if (!speech) return;
    const subs = [
      speech.addListener('start', () => {
        if (current.current === 'preparing') change('listening');
      }),
      speech.addListener('volumechange', e => setLevel(Math.max(0, Math.min(1, e.value / 10)))),
      speech.addListener('result', e => {
        if (current.current === 'idle') return;
        const transcript = e.results[0]?.transcript;
        if (!transcript) return;
        const text = appendSpeech(prefix.current, transcript);
        setDraft(text);
        if (e.isFinal) prefix.current = text;
      }),
      speech.addListener('end', () => change('idle')),
      speech.addListener('error', e => {
        change('idle');
        if (e.error !== 'aborted') onError.current(e.error === 'no-speech'
          ? 'I didn’t catch that. Tap Talk to try again.'
          : 'Dictation stopped. Check microphone and speech access in Settings.');
      }),
      AppState.addEventListener('change', state => {
        if (state === 'background' && current.current !== 'idle') {
          change('idle');
          speech.abort();
        }
      }),
    ];
    return () => {
      subs.forEach(sub => sub.remove());
      if (current.current !== 'idle') {
        current.current = 'idle';
        speech.abort();
      }
    };
  }, [setDraft]);

  useEffect(() => {
    if (phase !== 'finishing') return;
    const timer = setTimeout(() => {
      if (current.current === 'finishing') {
        change('idle');
        speech?.abort();
      }
    }, 5000);
    return () => clearTimeout(timer);
  }, [phase]);

  async function toggle(draft: string) {
    if (!speech) return;
    try {
      if (current.current === 'listening') {
        change('finishing');
        speech.stop();
        return;
      }
      if (current.current !== 'idle') return;
      change('preparing');
      const permission = await speech.requestPermissionsAsync();
      if (current.current as Phase !== 'preparing') return;
      if (!permission.granted) {
        change('idle');
        report('Allow Microphone and Speech Recognition in iPhone Settings.');
        return;
      }
      prefix.current = draft;
      speech.start({
        lang: Intl.DateTimeFormat().resolvedOptions().locale,
        continuous: true, interimResults: true, addsPunctuation: true,
        volumeChangeEventOptions: { enabled: true, intervalMillis: 90 },
      });
    } catch {
      change('idle');
      report('Speech recognition is unavailable. Tap Talk to try again.');
    }
  }
  return { phase, level, toggle, secondsLeft: null, engine: null, loading: false };
}
