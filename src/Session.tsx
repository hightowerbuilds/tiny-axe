import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Joystick from './Joystick';
import Thinking from './Thinking';
import { colors as c, fonts as f, vibrate, type Feedback } from './theme';
import { useDictation } from './useDictation';
import { MAX_PROMPT, type SessionState, type Turn } from './protocol';
import { providerColor, providerName, type Ask, type OpenSession } from './sessions';
import { Button, Rule, Spinner, StateGlyph } from './Term';
import type { Selection } from './controls';

type Props = {
  ask: Ask;
  session: OpenSession;
  haptics: boolean;
  onBack: () => void;
};

const POLL_MS = 2000;

export default function Session({ ask, session, haptics, onBack }: Props) {
  const { height } = useWindowDimensions();
  const [draft, setDraft] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  // null while an existing session's history is still loading.
  const [state, setStateValue] = useState<SessionState | null>(session.id ? null : 'idle');
  const [pending, setPending] = useState('');
  const [sending, setSending] = useState(false);
  const [selection, setSelection] = useState<Selection>(null);
  const [error, setError] = useState('');
  const [takes, setTakes] = useState<string[]>([]);
  const [viewport, setViewport] = useState(410);
  const thread = useRef(session.id);
  const current = useRef(state);
  const alive = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastPrompt = useRef('');
  const beforeTake = useRef<string | null>(null);
  const transcript = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const list = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const offset = useRef(0);

  const feedback = (kind: Feedback) => { if (haptics) vibrate(kind); };
  const report = (message: string) => { setError(message); feedback('error'); };
  const voice = useDictation(setDraft, report);
  const speaking = voice.phase !== 'idle';
  const working = state === 'working';
  const busy = sending || working || state === null;
  const canSend = !busy && !speaking && !!draft.trim() && draft.length <= MAX_PROMPT;
  const canUndo = !busy && !speaking && takes.length > 0;
  const compact = height < 660;
  const agent = providerName(session.provider);

  function setState(next: SessionState) {
    current.current = next;
    setStateValue(next);
  }

  // Leaving only stops watching. The agent keeps working on your computer.
  useEffect(() => {
    if (session.id) void load(session.id);
    return () => { alive.current = false; clearTimeout(timer.current); };
  }, []);
  useEffect(() => {
    if (speaking || beforeTake.current === null) return;
    const original = beforeTake.current;
    beforeTake.current = null;
    if (draft !== original) setTakes(old => [...old, original]);
  }, [speaking, draft]);

  async function load(id: string) {
    clearTimeout(timer.current);
    const was = current.current;
    try {
      const reply = await ask({ kind: 'session', thread: id });
      if (!alive.current || reply?.kind !== 'session') return;
      setTurns(reply.turns);
      setPending(reply.pending ?? '');
      setState(reply.state);
      if (was === 'working' && reply.state === 'done') feedback('sent');
      if (reply.error) {
        report(reply.error);
        setDraft(old => old || lastPrompt.current);
      }
      if (reply.state === 'working') timer.current = setTimeout(() => void load(id), POLL_MS);
    } catch (err) {
      if (!alive.current) return;
      report(err instanceof Error ? err.message : 'Couldn’t reach your computer.');
      if (was === 'working') timer.current = setTimeout(() => void load(id), POLL_MS * 2);
      else if (was === null) setState('idle');
    }
  }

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
    if (!canSend || sending) return;
    const text = draft.trim();
    lastPrompt.current = text;
    clearHints();
    setSending(true);
    feedback('press');
    try {
      const reply = await ask({ kind: 'chat', text, thread: thread.current, provider: session.provider, background: true });
      if (!alive.current || !reply) return;
      if (reply.kind === 'started') {
        thread.current = reply.thread;
        setPending(text);
        setState('working');
        timer.current = setTimeout(() => void load(reply.thread), POLL_MS / 2);
      } else if (reply.kind === 'answer') {
        // An older bridge answers right away instead of working in the background.
        thread.current = reply.thread;
        setTurns(old => [...old, { prompt: text, answer: reply.text }]);
        feedback('sent');
      } else throw new Error('Your builder did not start the agent.');
      clearDraft();
    } catch (err) {
      if (alive.current) report(err instanceof Error ? err.message : 'Message failed. Your draft is still here.');
    } finally {
      if (alive.current) setSending(false);
    }
  }
  async function stop() {
    const id = thread.current;
    if (!id) return;
    feedback('press');
    try {
      await ask({ kind: 'stop', thread: id });
      if (alive.current) void load(id);
    } catch (err) {
      if (alive.current) report(err instanceof Error ? err.message : 'Couldn’t stop the agent.');
    }
  }

  const empty = !turns.length && !pending;
  const status = voice.phase === 'preparing' ? 'starting mic…'
    : voice.phase === 'finishing' ? (voice.loading ? 'loading voice model…' : 'transcribing…')
    : voice.phase === 'listening' ? 'listening…' : '';
  const hint = selection ? 'tap the center to ' + selection
    : voice.phase === 'listening' ? (voice.secondsLeft !== null ? voice.secondsLeft + 's left · ' : '') + 'tap stop to review'
    : working ? agent.toLowerCase() + ' keeps working if you leave'
    : speaking ? status : 'slide to select · tap to confirm';
  const subtitle = voice.phase === 'finishing' && voice.loading ? 'The first download can take a moment.'
    : speaking ? 'You can review your words before sending.'
    : draft ? 'Tap the mic to add more.' : 'Tap the mic to talk to ' + agent + '. Tap again to stop.';
  const title = session.title || turns[0]?.prompt || pending || 'new session';
  return (
    <View style={s.flex}>
      {voice.engine}
      <View style={s.header}>
        <View style={s.bar}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back to sessions" hitSlop={10} disabled={speaking}
            onPress={() => { feedback('tick'); onBack(); }} style={({ pressed }) => [s.back, pressed && { opacity: 0.6 }]}>
            <Text style={s.backText}>‹ sessions</Text>
          </Pressable>
          <Text style={[s.agent, { color: providerColor[session.provider] }]}>● {agent.toLowerCase()}</Text>
        </View>
        <View style={s.bar}>
          {state && <StateGlyph state={state} />}
          <Text accessibilityRole="header" numberOfLines={1} style={s.title}>{title}</Text>
          {working && <Button tone="danger" label="■ stop" accessibilityLabel="Stop agent" onPress={() => void stop()} />}
        </View>
      </View>
      <Rule />
      <View style={s.main} onLayout={e => setViewport(e.nativeEvent.layout.height)}>
        {state === null ? <View style={s.hero}><ActivityIndicator color={c.orange} /><Text style={s.sub}>opening session…</Text></View>
        : empty ? <Pressable accessible={false} style={s.hero} onPress={() => setSelection(null)}>
            {viewport > 75 && <Text style={s.heading}>
              <Text style={{ color: c.orange }}>❯ </Text>{status || 'what’s on your mind?'}<Cursor />
            </Text>}
            {viewport > 120 && <Text style={s.sub}>{subtitle}</Text>}
          </Pressable>
        : <ScrollView ref={list} contentContainerStyle={s.messages}
            onScroll={e => { offset.current = e.nativeEvent.contentOffset.y; }} scrollEventThrottle={32}
            onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}>
            {turns.map((turn, i) => <View key={i} style={s.turn}>
              <Text selectable style={s.prompt}><Text style={{ color: c.orange }}>❯ </Text>{turn.prompt}</Text>
              <Text selectable style={s.text}>{turn.answer}</Text>
            </View>)}
            {pending ? <View style={s.turn}>
              <Text style={s.prompt}><Text style={{ color: c.orange }}>❯ </Text>{pending}</Text>
              <View style={s.working}><Spinner /><Text style={s.sub}>{agent.toLowerCase()} is working…</Text></View>
              <Thinking />
            </View> : null}
          </ScrollView>}
      </View>
      {!!error && <View accessibilityLiveRegion="polite" style={s.note}>
        <Text style={[s.noteText, { color: c.red }]}>▲ {error}</Text>
        <Pressable hitSlop={12} onPress={clearHints} accessibilityRole="button" accessibilityLabel="Dismiss message">
          <Text style={s.dismiss}>✕</Text>
        </Pressable>
      </View>}
      <View style={[s.composer, compact && { minHeight: 46 }, speaking && { borderColor: c.orange }]}>
        <Text style={[s.caret, speaking && { transform: [{ scale: 1 + voice.level * 0.6 }] }]}>{speaking ? '●' : '❯'}</Text>
        <ScrollView ref={transcript} style={{ flex: 1, maxHeight: compact ? 80 : 120 }}
          onContentSizeChange={() => transcript.current?.scrollToEnd({ animated: false })}>
          <Text testID="draft" style={[s.draft, (!draft || busy) && { color: c.faint }]}>
            {sending ? 'sending…' : working && !draft ? 'waiting for ' + agent.toLowerCase() + '…' : draft || 'your words will appear here'}
          </Text>
        </ScrollView>
        {!!draft && !busy && !speaking && <Pressable accessibilityRole="button" accessibilityLabel="Clear draft"
          hitSlop={10} onPress={clearDraft}><Text style={s.dismiss}>✕</Text></Pressable>}
      </View>
      {draft.length > MAX_PROMPT && <Text style={[s.noteText, s.over]}>Use undo to get below 12,000 characters.</Text>}
      <View style={[s.controls, compact && { paddingTop: 2, paddingBottom: 0 }]}>
        <Joystick {...{ busy, selection, setSelection, canSend, canUndo, compact, feedback, undo, talk, scroll, send }}
          preparing={voice.phase === 'preparing' || voice.phase === 'finishing'} recording={speaking} />
        <Text style={s.tip}>{hint}</Text>
      </View>
    </View>
  );
}

function Cursor() {
  const [on, setOn] = useState(true);
  useEffect(() => {
    const timer = setInterval(() => setOn(v => !v), 530);
    return () => clearInterval(timer);
  }, []);
  return <Text style={{ color: on ? c.orange : 'transparent' }}>▌</Text>;
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  header: { paddingHorizontal: 16, paddingTop: 6, paddingBottom: 10, gap: 8 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 30 },
  back: { paddingVertical: 4, marginRight: 'auto' },
  backText: { fontFamily: f.medium, fontSize: 13, color: c.muted },
  agent: { fontFamily: f.medium, fontSize: 13 },
  title: { flex: 1, fontFamily: f.strong, fontSize: 15, color: c.text },
  main: { flex: 1, overflow: 'hidden', minHeight: 0 },
  hero: { flex: 1, justifyContent: 'center', paddingHorizontal: 22, gap: 10 },
  heading: { fontFamily: f.strong, fontSize: 19, color: c.text, lineHeight: 28 },
  sub: { color: c.muted, fontFamily: f.regular, fontSize: 13, lineHeight: 20 },
  messages: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 24, gap: 22 },
  turn: { gap: 8 },
  prompt: { fontFamily: f.medium, fontSize: 14, lineHeight: 21, color: c.text },
  text: { fontFamily: f.regular, fontSize: 14, lineHeight: 22, color: c.soft, paddingLeft: 17 },
  working: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 17 },
  note: { marginHorizontal: 18, flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 6 },
  noteText: { flex: 1, color: c.muted, fontSize: 12, fontFamily: f.medium, lineHeight: 18 },
  over: { marginHorizontal: 18, flex: 0 },
  dismiss: { fontFamily: f.medium, fontSize: 15, color: c.muted, paddingHorizontal: 4 },
  composer: { borderColor: c.line, borderWidth: 1, backgroundColor: c.frame, minHeight: 58, marginHorizontal: 14,
    borderRadius: 8, paddingHorizontal: 14, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 10 },
  caret: { fontFamily: f.strong, fontSize: 15, color: c.orange, width: 14, textAlign: 'center' },
  draft: { fontFamily: f.regular, color: c.text, fontSize: 14, lineHeight: 21, paddingVertical: 5 },
  controls: { alignItems: 'center', paddingTop: 14, paddingBottom: 10, gap: 6 },
  tip: { fontSize: 12, fontFamily: f.regular, color: c.muted, textAlign: 'center' },
});
