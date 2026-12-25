import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions,
} from 'react-native';
import { ChevronLeft, CircleX, X } from 'lucide-react-native';
import Joystick from './Joystick';
import Thinking from './Thinking';
import { colors as c, fonts as f, vibrate, type Feedback } from './theme';
import { useDictation } from './useDictation';
import { MAX_PROMPT, type Pair, type Turn } from './protocol';
import { exchange } from './client';
import { demoReply, providerColor, providerName, type OpenSession } from './sessions';
import type { Selection } from './controls';

const icon = require('../assets/icon.png');
const mountains = require('../assets/alpine.png');

type Props = {
  pair: Pair | null;
  session: OpenSession;
  history: Turn[] | undefined;
  haptics: boolean;
  onBack: () => void;
  onTurn: (thread: string, turn: Turn) => void;
};

export default function Session({ pair, session, history, haptics, onBack, onTurn }: Props) {
  const { height, width } = useWindowDimensions();
  const [draft, setDraft] = useState('');
  const [turns, setTurns] = useState<Turn[]>(history ?? []);
  const [selection, setSelection] = useState<Selection>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState('');
  const [takes, setTakes] = useState<string[]>([]);
  const beforeTake = useRef<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const transcript = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const list = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const thread = useRef(session.id);
  const offset = useRef(0);
  const [viewport, setViewport] = useState(410);

  const feedback = (kind: Feedback) => { if (haptics) vibrate(kind); };
  const report = (message: string) => { setError(message); feedback('error'); };
  const voice = useDictation(setDraft, report);
  const speaking = voice.phase !== 'idle';
  const loading = !!session.id && !history && turns.length === 0;
  const busy = !!pending || loading;
  const canSend = !busy && !speaking && !!draft.trim() && draft.length <= MAX_PROMPT;
  const canUndo = !busy && !speaking && takes.length > 0;
  const compact = height < 660;

  // History arrives from the builder after the screen opens.
  useEffect(() => { if (history && !turns.length) setTurns(history); }, [history]);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (speaking || beforeTake.current === null) return;
    const original = beforeTake.current;
    beforeTake.current = null;
    if (draft !== original) setTakes(old => [...old, original]);
  }, [speaking, draft]);

  function clearHints() {
    setError('');
    setSelection(null);
  }
  function clearDraft() {
    clearHints();
    setDraft('');
    setTakes([]);
  }
  function undo() {
    if (!canUndo) return;
    clearHints();
    feedback('tick');
    setDraft(takes.at(-1) ?? '');
    setTakes(old => old.slice(0, -1));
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
      let id: string;
      if (pair) {
        const reply = await exchange(pair, { kind: 'chat', text, thread: thread.current, provider: session.provider }, controller);
        if (reply.kind !== 'answer') throw new Error('Your builder did not return a reply.');
        answer = reply.text;
        id = reply.thread;
      } else {
        await new Promise(resolve => setTimeout(resolve, 450));
        answer = demoReply(session.provider, turns.length);
        id = thread.current ?? session.key;
      }
      if (controller.signal.aborted) return;
      thread.current = id;
      const turn = { prompt: text, answer };
      setTurns(old => [...old, turn]);
      onTurn(id, turn);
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
  const agent = providerName(session.provider);
  const status = voice.phase === 'preparing' ? 'Starting mic…'
    : voice.phase === 'finishing' ? (voice.loading ? 'Loading voice model…' : 'Transcribing…')
    : voice.phase === 'listening' ? 'Listening…' : '';
  const hint = selection ? 'Tap the center to ' + selection + '.'
    : voice.phase === 'listening' ? (voice.secondsLeft !== null ? voice.secondsLeft + 's left  ·  ' : '') + 'Tap Stop to review your draft.'
    : speaking ? (empty ? 'One moment…' : status) : 'Slide to select  ·  Tap to confirm';
  const subtitle = voice.phase === 'finishing' && voice.loading ? 'The first download can take a moment.'
    : speaking ? 'You can review your words before sending.'
    : draft ? 'Tap the mic to add more.' : 'Tap the mic to talk to ' + agent + '. Tap again to stop.';
  return (
    <View style={s.flex}>
      {voice.engine}
      <View style={s.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back to sessions" hitSlop={10} disabled={busy || speaking}
          onPress={() => { feedback('tick'); onBack(); }} style={s.back}>
          <ChevronLeft size={26} color={c.ink} strokeWidth={2.2} />
        </Pressable>
        <Text numberOfLines={1} style={s.title}>{session.title || (empty ? 'New session' : turns[0]?.prompt)}</Text>
        <View style={s.chip}>
          <View style={[s.dot, { backgroundColor: providerColor[session.provider] }]} />
          <Text style={s.chipText}>{agent}</Text>
        </View>
      </View>
      <View style={s.main} onLayout={e => setViewport(e.nativeEvent.layout.height)}>
        {loading ? <View style={s.hero}><ActivityIndicator color={c.green} /><Text style={s.sub}>Opening session…</Text></View>
        : empty ? <Pressable accessible={false} style={s.hero} onPress={() => setSelection(null)}>
            {viewport > 165 && <Image source={mountains} resizeMode="contain" style={{
              width: '100%', maxWidth: 425, height: Math.min(230, width * 0.49, viewport * 0.57),
            }} />}
            {viewport > 75 && <Text style={[s.heading, { fontSize: Math.min(33, width * 0.079) }]}>
              {status || 'What’s on your mind?'}
            </Text>}
            {viewport > 130 && <Text style={s.sub}>{subtitle}</Text>}
          </Pressable>
        : <ScrollView ref={list} contentContainerStyle={s.messages}
            onScroll={e => { offset.current = e.nativeEvent.contentOffset.y; }} scrollEventThrottle={32}
            onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}>
            {turns.map((turn, i) => <View key={i} style={s.turn}>
              <Text selectable style={s.prompt}>{turn.prompt}</Text>
              <View style={s.author}><Image source={icon} style={s.mini} /><Text style={s.link}>{pair ? agent : agent + ' · Demo'}</Text></View>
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
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingLeft: 10, paddingRight: 18, paddingTop: 10, paddingBottom: 10, gap: 6 },
  back: { padding: 6 },
  title: { flex: 1, fontSize: 21, color: c.ink, fontFamily: f.title, letterSpacing: -0.6 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: '#EDEFE6', borderWidth: 1,
    borderColor: '#DDE2D6', borderRadius: 30, paddingHorizontal: 12, minHeight: 33 },
  chipText: { color: c.ink, fontFamily: f.strong, fontSize: 14 },
  dot: { width: 8, height: 8, borderRadius: 8, backgroundColor: c.orange },
  main: { flex: 1, overflow: 'hidden', minHeight: 0 },
  hero: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingBottom: 9, gap: 6 },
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
  messages: { paddingHorizontal: 21, paddingTop: 20, paddingBottom: 28, gap: 26 },
  turn: { gap: 8 },
  prompt: { alignSelf: 'flex-end', backgroundColor: c.green, color: 'white', padding: 14,
    borderRadius: 21, borderBottomRightRadius: 5, maxWidth: '88%', fontFamily: f.regular, fontSize: 17, lineHeight: 24 },
  author: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  mini: { width: 23, height: 23, borderRadius: 7 },
  link: { fontFamily: f.strong, fontSize: 15, color: c.ink },
  text: { color: c.text, fontFamily: f.regular, fontSize: 17, lineHeight: 26 },
});
