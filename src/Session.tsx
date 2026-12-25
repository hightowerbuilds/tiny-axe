import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Thinking from './Thinking';
import { colors as c, fonts as f, vibrate, type Feedback } from './theme';
import { MAX_PROMPT, type SessionState, type Turn } from './protocol';
import { providerColor, providerName, type Ask, type OpenSession } from './sessions';
import { Button, Rule, Spinner, StateGlyph } from './Term';

type Props = {
  ask: Ask;
  session: OpenSession;
  haptics: boolean;
  onBack: () => void;
};

const POLL_MS = 2000;

export default function Session({ ask, session, haptics, onBack }: Props) {
  const insets = useSafeAreaInsets();
  const [draft, setDraft] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  // null while an existing session's history is still loading.
  const [state, setStateValue] = useState<SessionState | null>(session.id ? null : 'idle');
  const [pending, setPending] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [viewport, setViewport] = useState(410);
  const thread = useRef(session.id);
  const current = useRef(state);
  const alive = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastPrompt = useRef('');
  const list = useRef<React.ComponentRef<typeof ScrollView>>(null);

  const feedback = (kind: Feedback) => { if (haptics) vibrate(kind); };
  const report = (message: string) => { setError(message); feedback('error'); };
  const working = state === 'working';
  const busy = sending || working || state === null;
  const canSend = !busy && !!draft.trim() && draft.length <= MAX_PROMPT;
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
      } else throw new Error('Your computer did not start the agent.');
      setDraft('');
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
  const subtitle = 'Type, or tap the keyboard’s mic to dictate. Send when it reads right.';
  const title = session.title || turns[0]?.prompt || pending || 'new session';
  return (
    <KeyboardAvoidingView style={s.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={-insets.bottom}>
      <View style={s.header}>
        <View style={s.bar}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back to sessions" hitSlop={10}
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
        : empty ? <View style={s.hero}>
            {viewport > 75 && <Text style={s.heading}>
              <Text style={{ color: c.orange }}>❯ </Text>what’s on your mind?<Cursor />
            </Text>}
            {viewport > 120 && <Text style={s.sub}>{subtitle}</Text>}
          </View>
        : <ScrollView ref={list} contentContainerStyle={s.messages}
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
      <View style={s.composer}>
        <Text style={s.caret}>❯</Text>
        <TextInput testID="draft" value={draft} onChangeText={text => { setDraft(text); if (error) setError(''); }}
          multiline editable={!sending} placeholder={working ? agent.toLowerCase() + ' is working · you can type the next message'
            : 'message ' + agent.toLowerCase() + '…'}
          placeholderTextColor={c.faint} selectionColor={c.orange} keyboardAppearance="dark"
          accessibilityLabel={'Message ' + agent} style={s.input} />
        <Pressable accessibilityRole="button" accessibilityLabel="Send" disabled={!canSend} onPress={() => void send()}
          hitSlop={8} style={({ pressed }) => [s.send, !canSend && s.sendOff, pressed && { opacity: 0.75 }]}>
          {sending ? <ActivityIndicator color={c.onOrange} size="small" />
            : <Text style={[s.sendText, !canSend && { color: c.faint }]}>↑</Text>}
        </Pressable>
      </View>
      {draft.length > MAX_PROMPT && <Text style={[s.noteText, s.over]}>Keep it under 12,000 characters.</Text>}
    </KeyboardAvoidingView>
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
  composer: { borderColor: c.line, borderWidth: 1, backgroundColor: c.frame, marginHorizontal: 14, marginTop: 6, marginBottom: 10,
    borderRadius: 8, paddingLeft: 14, paddingRight: 6, paddingVertical: 6, flexDirection: 'row', alignItems: 'flex-end', gap: 10 },
  caret: { fontFamily: f.strong, fontSize: 15, color: c.orange, width: 14, textAlign: 'center', paddingBottom: 9 },
  input: { flex: 1, fontFamily: f.regular, color: c.text, fontSize: 15, lineHeight: 21, maxHeight: 140,
    paddingTop: 8, paddingBottom: 8, outlineWidth: 0 },
  send: { width: 38, height: 38, borderRadius: 19, backgroundColor: c.orange, alignItems: 'center', justifyContent: 'center' },
  sendOff: { backgroundColor: c.raised },
  sendText: { fontFamily: f.strong, fontSize: 18, color: c.onOrange },
});
