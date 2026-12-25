import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Image, Pressable,
  ScrollView, StyleSheet, Text, View, useWindowDimensions,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import { ChevronDown, CircleX, SquarePen, X } from 'lucide-react-native';
import { DMSans_400Regular } from '@expo-google-fonts/dm-sans/400Regular';
import { DMSans_500Medium } from '@expo-google-fonts/dm-sans/500Medium';
import { DMSans_700Bold } from '@expo-google-fonts/dm-sans/700Bold';
import { Fraunces_600SemiBold } from '@expo-google-fonts/fraunces/600SemiBold';
import Joystick from './src/Joystick';
import Connection from './src/Connection';
import Thinking from './src/Thinking';
import { colors as c, fonts as f, vibrate, type Feedback } from './src/theme';
import { useDictation } from './src/useDictation';
import { MAX_PROMPT, type Pair } from './src/protocol';
import { savedPair, exchange } from './src/client';
import type { Selection } from './src/controls';

type Turn = { prompt: string; answer: string };
const icon = require('./assets/icon.png');
const mountains = require('./assets/alpine.png');

export default function App() {
  const [loaded, error] = useFonts({
    DMRegular: DMSans_400Regular, DMMedium: DMSans_500Medium,
    DMBold: DMSans_700Bold, Fraunces: Fraunces_600SemiBold,
  });
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <View style={s.background}>
        {loaded || error ? <Chat /> : <ActivityIndicator color={c.ink} />}
      </View>
    </SafeAreaProvider>
  );
}

function Chat() {
  const { height, width } = useWindowDimensions();
  const [draft, setDraft] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [pair, setPair] = useState<Pair | null>(null);
  const [ready, setReady] = useState(false);
  const [settings, setSettings] = useState(false);
  const [haptics, setHaptics] = useState(true);
  const [selection, setSelection] = useState<Selection>(null);
  const [error, setError] = useState('');
  const [reset, setReset] = useState(false);
  const [pending, setPending] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const beforeTake = useRef<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const transcript = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const list = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const thread = useRef<string | undefined>(undefined);
  const offset = useRef(0);
  const [viewport, setViewport] = useState(410);

  const feedback = (kind: Feedback) => { if (haptics) vibrate(kind); };
  const report = (message: string) => { setError(message); feedback('error'); };
  const voice = useDictation(setDraft, report);
  const speaking = voice.phase !== 'idle';
  const busy = !!pending || !ready;
  const canSend = !busy && !speaking && !!draft.trim() && draft.length <= MAX_PROMPT;
  const canUndo = !busy && !speaking && history.length > 0;
  const compact = height < 660;

  useEffect(() => {
    if (speaking || beforeTake.current === null) return;
    const original = beforeTake.current;
    beforeTake.current = null;
    if (draft !== original) setHistory(old => [...old, original]);
  }, [speaking, draft]);

  useEffect(() => {
    let alive = true;
    savedPair().then(saved => { if (alive) setPair(saved); })
      .catch(() => setError('Couldn’t restore the Mac connection. Pair again in Settings.'))
      .finally(() => { if (alive) setReady(true); });
    return () => {
      alive = false;
      request.current?.abort();
    };
  }, []);

  function clearHints() {
    setError('');
    setSelection(null);
    setReset(false);
  }
  function clearDraft() {
    clearHints();
    setDraft('');
    setHistory([]);
  }
  function undo() {
    if (!canUndo) return;
    clearHints();
    feedback('tick');
    setDraft(history.at(-1) ?? '');
    setHistory(old => old.slice(0, -1));
  }
  function talk() {
    clearHints();
    feedback('press');
    if (!speaking) beforeTake.current = draft;
    void voice.toggle(draft);
  }
  function scroll(dir: 'up' | 'down') {
    list.current?.scrollTo({ y: Math.max(0, offset.current + (dir === 'up' ? -1 : 1) * viewport * 0.72), animated: true });
  }
  function newChat() {
    thread.current = undefined;
    setTurns([]);
    clearHints();
  }
  async function send() {
    if (!canSend || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const text = draft.trim();
    clearHints();
    setPending(text);
    feedback('press');
    try {
      let answer: string;
      if (pair) {
        const reply = await exchange(pair, { kind: 'chat', text, thread: thread.current }, controller);
        if (reply.kind !== 'answer') throw new Error('Mac did not return a reply.');
        answer = reply.text;
        thread.current = reply.thread;
      } else {
        await new Promise(resolve => setTimeout(resolve, 450));
        answer = turns.length === 0
          ? 'I got your message. This demo stays on your phone. Tap Demo above to pair with Claude on your Mac.'
          : 'Message ' + (turns.length + 1) + ' received locally. Flick the joystick up or down to browse your conversation.';
      }
      if (controller.signal.aborted) return;
      setTurns(old => [...old, { prompt: text, answer }]);
      clearDraft();
      feedback('sent');
    } catch (err) {
      report(err instanceof Error ? err.message : 'Message failed. Your draft is still here.');
    } finally {
      request.current = null;
      setPending('');
    }
  }

  const empty = !turns.length && !pending;
  const status = voice.phase === 'preparing' ? 'Starting mic…'
    : voice.phase === 'finishing' ? (voice.loading ? 'Loading voice model…' : 'Transcribing…')
    : voice.phase === 'listening' ? 'Listening…' : '';
  const hint = selection ? 'Tap the center to ' + selection + '.'
    : voice.phase === 'listening' ? (voice.secondsLeft !== null ? voice.secondsLeft + 's left  ·  ' : '') + 'Tap Stop to review your draft.'
    : speaking ? (empty ? 'One moment…' : status) : 'Slide to select  ·  Tap to confirm';
  const subtitle = voice.phase === 'finishing' && voice.loading ? 'The first download can take a moment.'
    : speaking ? 'You can review your words before sending.'
    : draft ? 'Tap the mic to add more.' : 'Tap the mic to talk. Tap again to stop.';
  return (
    <SafeAreaView style={s.page}>
      {voice.engine}
      <View style={s.flex}>
        <View style={s.header}>
          <Image source={icon} style={s.logo} />
          <Text style={s.name}>Tiny Axe</Text>
          <View style={s.flex} />
          <Pressable accessibilityLabel="Settings" accessibilityRole="button" disabled={busy || speaking}
            style={s.pill} onPress={() => { clearHints(); setSettings(true); feedback('tick'); }}>
            <View style={[s.dot, pair && { backgroundColor: c.green }]} />
            <Text style={s.pillText}>{pair ? 'Mac' : 'Demo'}</Text>
            <ChevronDown size={15} strokeWidth={2.2} color={c.ink} />
          </Pressable>
          {!empty && <Pressable accessibilityLabel="New chat" accessibilityRole="button" hitSlop={8} disabled={busy || speaking}
            onPress={() => { clearHints(); setReset(true); }} style={s.reset}>
            <SquarePen size={21} color={c.ink} />
          </Pressable>}
        </View>
        {reset && <View style={s.confirm}>
          <Text style={[s.text, s.flex]}>Clear this chat?</Text>
          <Pressable onPress={() => setReset(false)} hitSlop={8}><Text style={s.link}>Cancel</Text></Pressable>
          <Pressable onPress={newChat} hitSlop={8}><Text style={[s.link, { color: c.error }]}>Clear</Text></Pressable>
        </View>}
        <View style={s.main} onLayout={e => setViewport(e.nativeEvent.layout.height)}>
          {empty ? <Pressable accessible={false} style={s.hero} onPress={() => { setSelection(null); }}>
            {viewport > 165 && <Image source={mountains} resizeMode="contain" style={{
              width: '100%', maxWidth: 425, height: Math.min(230, width * 0.49, viewport * 0.57),
            }} />}
            {viewport > 75 && <Text style={[s.heading, { fontSize: Math.min(33, width * 0.079) }]}>
              {status || 'What’s on your mind?'}
            </Text>}
            {viewport > 130 && <Text style={s.sub}>{subtitle}</Text>}
          </Pressable> : <ScrollView ref={list} contentContainerStyle={s.messages}
            onScroll={e => { offset.current = e.nativeEvent.contentOffset.y; }} scrollEventThrottle={32}
            onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })} >
            {turns.map((turn, i) => <View key={i} style={s.turn}>
              <Text selectable style={s.prompt}>{turn.prompt}</Text>
              <View style={s.author}><Image source={icon} style={s.mini} /><Text style={s.link}>{pair ? 'Claude' : 'Tiny Axe · Demo'}</Text></View>
              <Text selectable style={s.text}>{turn.answer}</Text>
            </View>)}
            {pending ? <View style={s.turn}>
              <Text style={s.prompt}>{pending}</Text>
              <View style={s.author}><Image source={icon} style={s.mini} /><Text style={s.sub}>Thinking…</Text></View>
              <Thinking />
            </View> : null}
          </ScrollView>}
        </View>
        {!!error && <View accessibilityLiveRegion="polite" style={s.note}>
          <Text style={[s.noteText, { color: c.error }]}>{error}</Text>
          <Pressable hitSlop={12} onPress={clearHints} accessibilityLabel="Dismiss message"><X size={17} color={c.muted} /></Pressable>
        </View>}
        <View style={[s.composer, compact && { minHeight: 53 }, speaking && { borderColor: c.orange }]}>
          {speaking && <View style={[s.dot, { transform: [{ scale: 1 + voice.level }] }]} />}
          <ScrollView ref={transcript} style={{ flex: 1, maxHeight: compact ? 82 : 130 }}
            onContentSizeChange={() => transcript.current?.scrollToEnd({ animated: false })}>
            <Text testID="draft" style={[s.draft, (!draft || !!pending) && { color: c.muted }]}>
              {pending ? 'Waiting for a reply…' : draft || 'Your words will appear here.'}
            </Text>
          </ScrollView>
          {!!draft && !busy && !speaking && <Pressable accessibilityRole="button" accessibilityLabel="Clear draft"
            hitSlop={10} onPress={clearDraft}><CircleX size={21} color={c.muted} /></Pressable>}
        </View>
        {draft.length > MAX_PROMPT && <Text style={s.noteText}>Use Undo to get below 12,000 characters.</Text>}
        <View style={[s.controls, compact && { paddingTop: 4, paddingBottom: 0 }]}>
          <Joystick {...{ busy, selection, setSelection, canSend, canUndo, compact, feedback, undo, talk, scroll, send }}
            preparing={voice.phase === 'preparing' || voice.phase === 'finishing'} recording={speaking} />
          <View style={s.hint}><Text style={s.tip}>{hint}</Text></View>
        </View>
      </View>
      {settings && <Connection {...{ pair, haptics, setHaptics }} close={() => setSettings(false)}
        onChange={next => { setPair(next); newChat(); setSettings(false); }} />}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  background: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#E5E8DF' },
  page: { flex: 1, width: '100%', maxWidth: 540, backgroundColor: c.paper },
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 21, paddingTop: 13, paddingBottom: 12, gap: 10 },
  logo: { width: 36, height: 36, borderRadius: 10, borderWidth: 0.5, borderColor: '#24372822' },
  name: { fontSize: 25, color: c.ink, fontFamily: f.title, letterSpacing: -1 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: '#EDEFE6', borderWidth: 1,
    borderColor: '#DDE2D6', borderRadius: 30, paddingHorizontal: 12, minHeight: 37 },
  pillText: { color: c.ink, fontFamily: f.strong, fontSize: 14 },
  dot: { width: 8, height: 8, borderRadius: 8, backgroundColor: c.orange },
  reset: { padding: 5 },
  main: { flex: 1, overflow: 'hidden', minHeight: 0 },
  hero: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingBottom: 9 },
  heading: { color: c.ink, fontFamily: f.title, textAlign: 'center', letterSpacing: -1.2, marginTop: 18 },
  sub: { color: c.muted, fontFamily: f.regular, fontSize: 16, lineHeight: 24, marginTop: 6, textAlign: 'center' },
  composer: { borderColor: c.line, borderWidth: 1, backgroundColor: c.white, minHeight: 68, marginHorizontal: 20,
    borderRadius: 22, paddingHorizontal: 18, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', gap: 13,
    boxShadow: '0 2px 4px #24372908, 0 5px 14px #24372905' },
  draft: { fontFamily: f.regular, color: c.text, fontSize: 17, lineHeight: 24, paddingVertical: 6 },
  controls: { alignItems: 'center', paddingTop: 21, paddingBottom: 14 },
  hint: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 11 },
  tip: { fontSize: 13, fontFamily: f.medium, color: c.muted, textAlign: 'center' },
  note: { marginHorizontal: 23, flexDirection: 'row', alignItems: 'center', gap: 14, marginVertical: 8 },
  noteText: { flex: 1, color: c.muted, fontSize: 14, fontFamily: f.medium, lineHeight: 19 },
  confirm: { flexDirection: 'row', alignItems: 'center', padding: 15, gap: 16, backgroundColor: '#E8EBE1' },
  messages: { paddingHorizontal: 21, paddingTop: 20, paddingBottom: 28, gap: 26 },
  turn: { gap: 8 },
  prompt: { alignSelf: 'flex-end', backgroundColor: c.green, color: 'white', padding: 14,
    borderRadius: 21, borderBottomRightRadius: 5, maxWidth: '88%', fontFamily: f.regular, fontSize: 17, lineHeight: 24 },
  author: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  mini: { width: 23, height: 23, borderRadius: 7 },
  link: { fontFamily: f.strong, fontSize: 15, color: c.ink },
  text: { color: c.text, fontFamily: f.regular, fontSize: 17, lineHeight: 26 },
});
