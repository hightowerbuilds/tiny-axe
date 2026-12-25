import React, { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
  IOSOutputFormat, RecordingPresets, requestRecordingPermissionsAsync,
  setAudioModeAsync, useAudioRecorder,
} from 'expo-audio';
import { consumeRecording } from './recording';
import VoiceEngine from './VoiceEngine';
import { appendSpeech, type Phase, type Recording, type Reply } from './voice';

const maxSeconds = 30;
const options = {
  ...RecordingPresets.HIGH_QUALITY,
  extension: '.wav', sampleRate: 16000, numberOfChannels: 1, isMeteringEnabled: true,
  ios: { ...RecordingPresets.HIGH_QUALITY.ios, outputFormat: IOSOutputFormat.LINEARPCM },
};
const loadError = 'Couldn’t load speech recognition. Check your connection and tap Talk to retry.';
const closeMic = () => setAudioModeAsync({ allowsRecording: false }).catch(() => {});

export function usePreviewDictation(setDraft: (text: string) => void, report: (message: string) => void, onMic?: (on: boolean) => void) {
  const recorder = useAudioRecorder(options);
  // iOS mutes haptics while the mic records, so report the mic just before it opens and once it closes.
  const mic = useRef(onMic);
  mic.current = onMic;
  const live = useRef(false);
  async function micOff() {
    await closeMic();
    if (live.current) { live.current = false; mic.current?.(false); }
  }
  const [phase, setPhase] = useState<Phase>('idle');
  const [secondsLeft, setSecondsLeft] = useState(maxSeconds);
  const [level, setLevel] = useState(0);
  const [engine, setEngine] = useState<'off' | 'loading' | 'ready'>('off');
  const [job, setJob] = useState<Recording | null>(null);
  const current = useRef<Phase>('idle');
  const prefix = useRef('');
  const take = useRef(0);

  function change(next: Phase) {
    current.current = next;
    setPhase(next);
    if (next === 'idle') {
      setJob(null);
      setLevel(0);
    }
  }

  async function stop(discard = false) {
    if (current.current !== 'listening') return;
    const id = take.current;
    change('finishing');
    try {
      await recorder.stop();
      await micOff();
      const uri = recorder.uri;
      if (!uri) throw new Error('Missing recording');
      const data = await consumeRecording(uri, discard || id !== take.current);
      if (id !== take.current) return;
      if (discard) change('idle');
      else setJob({ id, data });
    } catch {
      await micOff();
      if (id !== take.current) return;
      change('idle');
      report('Couldn’t finish recording. Tap Talk to try again.');
    }
  }

  async function toggle(draft: string) {
    if (current.current === 'listening') return stop();
    if (current.current !== 'idle') return;
    const id = ++take.current;
    prefix.current = draft;
    change('preparing');
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (id !== take.current) return;
      if (!permission.granted) {
        change('idle');
        report('Allow microphone access in Settings, then tap Talk again.');
        return;
      }
      live.current = true;
      mic.current?.(true);
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      if (id !== take.current) return void micOff();
      await recorder.prepareToRecordAsync();
      recorder.record();
      if (id !== take.current) {
        await recorder.stop();
        if (recorder.uri) await consumeRecording(recorder.uri, true);
        return void micOff();
      }
      setSecondsLeft(maxSeconds);
      change('listening');
      setEngine(old => old === 'off' ? 'loading' : old);
    } catch {
      await micOff();
      if (id !== take.current) return;
      change('idle');
      report('Couldn’t start recording. Check microphone access and tap Talk again.');
    }
  }

  function onReply(message: Reply) {
    if (message.type === 'ready') {
      setEngine('ready');
      return;
    }
    if (message.id !== undefined && message.id !== take.current) return;
    if (message.type === 'failed') {
      setEngine('off');
      if (current.current === 'idle') return;
      if (current.current === 'listening') void stop(true);
      else {
        ++take.current;
        change('idle');
      }
      report(message.id === undefined ? loadError : 'Couldn’t transcribe that. Tap Talk to try again.');
      return;
    }
    if (message.type !== 'text' || current.current !== 'finishing') return;
    const text = message.text.trim();
    if (text) setDraft(appendSpeech(prefix.current, text));
    else report('I didn’t catch that. Tap Talk to try again.');
    change('idle');
  }

  useEffect(() => {
    if (phase !== 'listening') return;
    const meter = setInterval(() => {
      const { durationMillis, metering } = recorder.getStatus();
      setSecondsLeft(Math.max(0, maxSeconds - Math.floor(durationMillis / 1000)));
      const db = metering ?? -60;
      setLevel(Math.max(0, Math.min(1, (db + 60) / 50)));
    }, 120);
    const limit = setTimeout(() => void stop(), maxSeconds * 1000);
    return () => { clearInterval(meter); clearTimeout(limit); };
  }, [phase, recorder]);

  useEffect(() => {
    if (phase !== 'finishing') return;
    const timer = setTimeout(() => {
      if (current.current === 'finishing') onReply({ type: 'failed', id: engine === 'ready' ? take.current : undefined });
    }, 90000);
    return () => clearTimeout(timer);
  }, [phase, engine]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'background') return;
      if (current.current === 'listening') void stop(true);
      if (current.current === 'preparing') {
        ++take.current;
        change('idle');
      }
    });
    return () => {
      subscription.remove();
      ++take.current;
      if (current.current === 'listening') void stop(true);
    };
  }, [recorder]);

  return {
    phase, level, toggle, secondsLeft, loading: engine === 'loading',
    engine: engine === 'off' ? null : <VoiceEngine job={engine === 'ready' ? job : null} onReply={onReply} />,
  };
}
