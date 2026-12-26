import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Keyboard, LayoutAnimation, Pressable, ScrollView, StyleSheet, Text,
  TextInput, View,
} from 'react-native';
import AboveKeyboard from './AboveKeyboard';
import Axe from './Axe';
import Markdown, { type Box } from './Markdown';
import { confirmOwner } from './owner';
import Thinking from './Thinking';
import { colors as c, fonts as f, vibrate, type Feedback } from './theme';
import { MAX_PROMPT, type Approval, type DogEar, type Queued, type SessionState } from './protocol';
import { providerColor, providerName, type Ask, type OpenSession } from './sessions';
import { stamp } from './time';
import { earlier, EMPTY, last, newer, SILENT, written, type Transcript } from './transcript';
import { Button, CopyButton, KeyButton, Rule, Spinner, StateGlyph } from './Term';

type Props = {
  ask: Ask;
  session: OpenSession;
  haptics: boolean;
  // On an iPad there is room to see the chat while writing.
  roomy: boolean;
  onBack: () => void;
  // After the session moved to History.
  onClosed: () => void;
  // Shows the pieces dog-eared from this chat.
  onDogEars: (thread: string, title: string) => void;
};

// While an agent works the phone checks every second, so its reply appears as it's written.
const POLL_MS = 1000;

export default function Session({ ask, session, haptics, roomy, onBack, onClosed, onDogEars }: Props) {
  const [draft, setDraft] = useState('');
  // What the phone has of the chat; the refs hold the same, for asking only for what is missing.
  const [chat, setChat] = useState(EMPTY);
  const kept = useRef(EMPTY);
  const live = useRef(SILENT);
  const loads = useRef(0);
  const [fetching, setFetching] = useState(false);
  // Where the list is, to stay put when earlier messages appear above.
  const scroll = useRef({ y: 0, height: 0, hold: false });
  const shown = useRef(0);
  // null while an existing session's history is still loading.
  const [state, setStateValue] = useState<SessionState | null>(session.id ? null : 'idle');
  const [pending, setPending] = useState('');
  const [partial, setPartial] = useState('');
  // A tool call waiting for your OK, and whether an answer to it is on its way.
  const [approval, setApproval] = useState<Approval | null>(null);
  const [answering, setAnswering] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  // Messages waiting their turn on the computer, and whether they wait for you to say so.
  // null until a bridge that can queue them says what waits.
  const [queue, setQueue] = useState<Queued[] | null>(null);
  const [held, setHeld] = useState(false);
  // A message the agent failed on while you were writing another.
  const [left, setLeft] = useState('');
  const [changing, setChanging] = useState(false);
  // What the agent has done so far this turn ("read README.md", "run npm test").
  const [steps, setSteps] = useState<string[]>([]);
  const [allSteps, setAllSteps] = useState(false);
  // null until the bridge lists them; an older bridge has none, so no axes show.
  const [dogears, setDogears] = useState<DogEar[] | null>(null);
  const axing = useRef(false);
  // Opened from a dog ear: scroll to that piece instead of the end.
  const [find, setFind] = useState(session.find);
  const content = useRef<Box>(null);
  const folder = useRef(session.folder);
  // The name, the times, and whether it is in History; double-tapping the name renames it.
  const [name, setName] = useState(session.title ?? '');
  const [times, setTimes] = useState<{ started?: number; updated?: number; ended?: number }>({});
  const [archived, setArchived] = useState(!!session.archived);
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [moving, setMoving] = useState(false);
  const lastTap = useRef(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  // While typing, the message box takes over the screen above the keyboard.
  const [typing, setWriting] = useState(false);
  const writing = typing && !roomy;
  const thread = useRef(session.id);
  const current = useRef(state);
  // Whether more is coming, so the phone keeps checking.
  const following = useRef(false);
  const alive = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastPrompt = useRef('');
  // Whether a message that failed was already put back in the box, so clearing it sticks.
  const returned = useRef(false);
  const draftNow = useRef('');
  draftNow.current = draft;
  const list = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);

  const feedback = (kind: Feedback) => { if (haptics) vibrate(kind); };
  const report = (message: string) => { setError(message); feedback('error'); };
  const working = state === 'working';
  const waiting = !!queue?.length;
  const busy = sending || state === null || (working && !queue);
  const canSend = !busy && !!draft.trim() && draft.length <= MAX_PROMPT;
  const agent = providerName(session.provider);

  function setState(next: SessionState) {
    current.current = next;
    setStateValue(next);
  }

  function keep(next: Transcript) {
    kept.current = next;
    setChat(next);
  }

  // Leaving only stops watching. The agent keeps working on your computer.
  useEffect(() => {
    if (session.id) void load(session.id);
    ask({ kind: 'dogears' }).then(reply => { if (alive.current && reply?.kind === 'dogears') setDogears(reply.dogears); })
      .catch(() => undefined);
    return () => { alive.current = false; clearTimeout(timer.current); };
  }, []);

  async function load(id: string) {
    clearTimeout(timer.current);
    const was = current.current;
    // Only the newest request counts, so a slow answer can't undo a later one.
    const mine = ++loads.current;
    const { id: name, at } = live.current;
    try {
      const reply = await ask({ kind: 'session', thread: id, after: last(kept.current), live: name ? { id: name, at } : undefined });
      if (!alive.current || mine !== loads.current || reply?.kind !== 'session') return;
      keep(newer(kept.current, reply));
      live.current = written(live.current, reply);
      setPending(reply.pending ?? '');
      setPartial(live.current.text);
      setSteps(reply.state === 'working' ? reply.steps ?? [] : []);
      const more = reply.state === 'working' || (!!reply.queue?.length && !reply.held);
      following.current = more;
      setQueue(reply.queue ?? null);
      setHeld(!!reply.held);
      const asking = reply.state === 'working' ? reply.approval ?? null : null;
      setApproval(old => {
        if (asking && asking.call !== old?.call) { feedback('tick'); setUnconfirmed(false); }
        return asking;
      });
      if (reply.folder) folder.current = reply.folder;
      if (reply.title) setName(reply.title);
      if (reply.started) setTimes({ started: reply.started, updated: reply.updated, ended: reply.ended });
      setArchived(!!reply.ended);
      setState(reply.state);
      if (was === 'working' && reply.state === 'done') feedback('sent');
      if (reply.error) report(reply.error);
      // What you are writing now comes first.
      const unsent = reply.unsent ?? (reply.error ? lastPrompt.current : '');
      if (unsent && !returned.current) {
        returned.current = true;
        if (draftNow.current) setLeft(unsent);
        else setDraft(unsent);
      } else if (!unsent && reply.state === 'working') returned.current = false;
      // Now that it is on the screen. If this gets lost, the list shows it as new once more.
      if (reply.last !== undefined && reply.updated && (reply.state === 'done' || reply.state === 'failed')) {
        ask({ kind: 'seen', thread: id, updated: reply.updated }).catch(() => undefined);
      }
      if (more) timer.current = setTimeout(() => void load(id), POLL_MS);
    } catch (err) {
      if (!alive.current || mine !== loads.current) return;
      report(err instanceof Error ? err.message : 'Couldn’t reach your computer.');
      if (following.current) timer.current = setTimeout(() => void load(id), POLL_MS * 2);
      else if (was === null) setState('idle');
    }
  }

  async function loadEarlier(id: string) {
    if (fetching) return;
    setFetching(true);
    try {
      const page = await ask({ kind: 'turns', thread: id, before: kept.current.first });
      if (!alive.current || page?.kind !== 'turns') return;
      scroll.current.hold = page.turns.length > 0;
      keep(earlier(kept.current, page));
    } catch (err) {
      if (!alive.current) return;
      setFind(undefined);
      report(err instanceof Error ? err.message : 'Couldn’t load earlier messages.');
    } finally {
      if (alive.current) setFetching(false);
    }
  }
  const more = chat.oldest < chat.first;
  // A dog ear from further back: fetch until its piece is here.
  useEffect(() => {
    if (find && more && !fetching && thread.current && !chat.turns.some(t => t.answer.includes(find))) void loadEarlier(thread.current);
  }, [find, chat, fetching]);

  const turns = chat.turns;
  const saved = useMemo(() => new Set(dogears?.filter(d => d.kind === 'clip' && d.thread === thread.current).map(d => d.text)), [dogears, turns]);
  async function axe(source: string, turn: number) {
    const id = thread.current;
    if (!id || axing.current) return;
    axing.current = true;
    feedback('press');
    const old = dogears?.find(d => d.thread === id && d.text === source);
    try {
      const reply = await ask(old ? { kind: 'undogear', id: old.id } : { kind: 'dogear', thread: id, text: source, turn });
      if (alive.current && reply?.kind === 'dogears') setDogears(reply.dogears);
    } catch (err) {
      if (alive.current) report(err instanceof Error ? err.message : 'Couldn’t save that dog ear.');
    } finally {
      axing.current = false;
    }
  }
  function askAbout(excerpt: string) {
    feedback('press');
    setDraft(old => old ? old + '\n\n' + excerpt : excerpt);
    input.current?.focus();
  }
  function showPiece(piece: Box) {
    if (content.current) piece.measureLayout(content.current, (_x, y) => list.current?.scrollTo({ y: Math.max(0, y - 40), animated: false }), () => undefined);
  }

  function clearHints() {
    setError('');
  }
  function slide(next: boolean) {
    LayoutAnimation.configureNext(LayoutAnimation.create(220, 'easeInEaseOut', 'opacity'));
    setWriting(next);
  }
  async function send() {
    if (!canSend || sending) return;
    const text = draft.trim();
    lastPrompt.current = text;
    setFind(undefined);
    clearHints();
    setSending(true);
    Keyboard.dismiss();
    try {
      const reply = await ask({ kind: 'chat', text, thread: thread.current, provider: session.provider, background: true,
        folder: thread.current ? undefined : session.folderId, queue: working || (waiting && !held) ? 'next' : 'now' });
      if (!alive.current || !reply) return;
      if (reply.kind === 'started') {
        thread.current = reply.thread;
        returned.current = false;
        following.current = true;
        setPending(text);
        setPartial('');
        live.current = SILENT;
        setSteps([]);
        setAllSteps(false);
        setState('working');
        timer.current = setTimeout(() => void load(reply.thread), POLL_MS / 2);
      } else if (reply.kind === 'queued') {
        thread.current = reply.thread;
        following.current = true;
        void load(reply.thread);
      } else if (reply.kind === 'answer') {
        // An older bridge answers right away instead of working in the background.
        thread.current = reply.thread;
        keep({ ...kept.current, turns: [...kept.current.turns, { prompt: text, answer: reply.text }] });
        feedback('sent');
      } else throw new Error('Your computer did not start the agent.');
      setDraft('');
    } catch (err) {
      if (alive.current) report(err instanceof Error ? err.message : 'Message failed. Your draft is still here.');
    } finally {
      if (alive.current) setSending(false);
    }
  }
  async function answer(allow: boolean) {
    const id = thread.current;
    if (!id || !approval || answering) return;
    setAnswering(true);
    setUnconfirmed(false);
    try {
      // Allowing needs Face ID; denying never does.
      if (allow && !await confirmOwner(`Allow ${agent.toLowerCase()} to ${approval.summary}`.slice(0, 120))) {
        if (alive.current) { setUnconfirmed(true); feedback('error'); }
        return;
      }
      const reply = await ask({ kind: 'approve', thread: id, call: approval.call, allow });
      if (reply?.kind === 'error') report(reply.message);
      if (alive.current) { setApproval(null); void load(id); }
    } catch (err) {
      if (alive.current) report(err instanceof Error ? err.message : 'Couldn’t reach your computer.');
    } finally {
      if (alive.current) setAnswering(false);
    }
  }
  // Takes a waiting message off the computer's list: back into the box to change it, or away.
  async function takeBack(item: Queued, edit: boolean) {
    const id = thread.current;
    if (!id || changing) return;
    feedback('press');
    setChanging(true);
    try {
      const reply = await ask({ kind: 'unqueue', thread: id, id: item.id });
      if (alive.current && edit && reply?.kind === 'unqueued') putBack(reply.text);
    } catch (err) {
      if (alive.current) report(err instanceof Error ? err.message : 'Couldn’t change that message.');
    } finally {
      if (alive.current) { setChanging(false); void load(id); }
    }
  }
  function putBack(text: string) {
    setDraft(old => old.trim() ? old + '\n\n' + text : text);
    input.current?.focus();
  }
  async function resume() {
    const id = thread.current;
    if (!id || changing) return;
    feedback('press');
    setChanging(true);
    clearHints();
    try {
      await ask({ kind: 'resume', thread: id });
      following.current = true;
    } catch (err) {
      if (alive.current) report(err instanceof Error ? err.message : 'Couldn’t reach your computer.');
    } finally {
      if (alive.current) { setChanging(false); void load(id); }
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

  const title = name || turns[0]?.prompt || pending || 'new session';
  const back = session.from ?? 'sessions';
  const canMove = !!thread.current && !working && !busy && !archived && !!times.started;

  function tapTitle() {
    const now = Date.now();
    if (now - lastTap.current < 400 && thread.current && times.started) {
      lastTap.current = 0;
      feedback('tick');
      setNameDraft(title);
      setRenaming(true);
    } else {
      lastTap.current = now;
    }
  }

  async function saveName() {
    const id = thread.current;
    const next = nameDraft.replace(/\s+/g, ' ').trim();
    setRenaming(false);
    if (!id || !next || next === title) return;
    const before = name;
    setName(next);
    try {
      const reply = await ask({ kind: 'rename', thread: id, title: next });
      if (alive.current && reply?.kind === 'renamed') { setName(reply.title); feedback('sent'); }
    } catch (err) {
      if (!alive.current) return;
      setName(before);
      report(err instanceof Error ? err.message : 'Couldn’t rename the session.');
    }
  }

  async function moveToHistory() {
    const id = thread.current;
    if (!id || moving) return;
    setMoving(true);
    feedback('press');
    try {
      await ask({ kind: 'archive', thread: id });
      if (alive.current) onClosed();
    } catch (err) {
      if (alive.current) report(err instanceof Error ? err.message : 'Couldn’t move the session to history.');
    } finally {
      if (alive.current) setMoving(false);
    }
  }

  async function reopen() {
    const id = thread.current;
    if (!id || moving) return;
    setMoving(true);
    try {
      await ask({ kind: 'restore', thread: id });
      if (!alive.current) return;
      feedback('sent');
      setArchived(false);
      void load(id);
    } catch (err) {
      if (alive.current) report(err instanceof Error ? err.message : 'Couldn’t reopen the session.');
    } finally {
      if (alive.current) setMoving(false);
    }
  }

  // Counts this chat's dog ears and opens them.
  const ears = dogears && !!thread.current && <Pressable accessibilityRole="button" hitSlop={8}
    accessibilityLabel={`${saved.size} dog ${saved.size === 1 ? 'ear' : 'ears'} from this chat`}
    onPress={() => { feedback('tick'); Keyboard.dismiss(); onDogEars(thread.current!, title); }}
    style={({ pressed }) => [s.ears, pressed && { backgroundColor: c.raised }]}>
    <Axe on={saved.size > 0} />
    <Text style={[s.earCount, saved.size > 0 && { color: c.text }]}>{saved.size}</Text>
  </Pressable>;

  return (
    <AboveKeyboard style={s.flex}>
      <View style={s.header}>
        <View style={s.bar}>
          <Pressable accessibilityRole="button" accessibilityLabel={'Back to ' + back} hitSlop={10}
            onPress={() => { feedback('tick'); Keyboard.dismiss(); onBack(); }}
            style={({ pressed }) => [s.back, pressed && { opacity: 0.6 }]}>
            <Text style={s.backText}>{roomy ? '✕ close' : '‹ ' + back}</Text>
          </Pressable>
          <Text numberOfLines={1} style={[s.agent, { color: providerColor[session.provider] }]}>
            ● {agent.toLowerCase()}{folder.current ? <Text style={{ color: c.soft }}> · {folder.current}</Text> : null}
          </Text>
        </View>
        <View style={s.bar}>
          {state && <StateGlyph state={state} />}
          {renaming
            ? <TextInput value={nameDraft} onChangeText={setNameDraft} autoFocus selectTextOnFocus maxLength={120}
                returnKeyType="done" onSubmitEditing={() => void saveName()} onBlur={() => void saveName()}
                selectionColor={c.accent} keyboardAppearance="dark" accessibilityLabel="Session name"
                style={[s.title, s.rename]} />
            : <Pressable style={s.flex} onPress={tapTitle} accessibilityRole="header"
                accessibilityLabel={title} accessibilityHint={times.started ? 'Double-tap quickly twice to rename' : undefined}
                onAccessibilityAction={e => { if (e.nativeEvent.actionName === 'rename') { setNameDraft(title); setRenaming(true); } }}
                accessibilityActions={times.started ? [{ name: 'rename', label: 'Rename' }] : undefined}>
                <Text numberOfLines={1} style={s.title}>{title}</Text>
              </Pressable>}
          {working && <Button tone="danger" label="■ stop" accessibilityLabel="Stop agent" onPress={() => void stop()} />}
          {canMove && !renaming && <Button label="→ history" accessibilityLabel="Move to history" onPress={() => void moveToHistory()} />}
        </View>
        {!!times.started && <Text style={s.times}>
          started {stamp(times.started)}
          {times.ended ? ' · ended ' + stamp(times.ended)
            : times.updated && times.updated - times.started > 60_000 ? ' · last active ' + stamp(times.updated) : ''}
        </Text>}
      </View>
      <Rule />
      {!writing && <View style={s.main}>
        {state === null ? <View style={s.hero}><ActivityIndicator color={c.accent} /></View>
        : <ScrollView ref={list} contentContainerStyle={[s.messages, roomy && s.column]}
            onScroll={e => { scroll.current.y = e.nativeEvent.contentOffset.y; }} scrollEventThrottle={32}
            // When the keyboard takes some of the space, what was just above the message box stays there.
            onLayout={e => {
              const { height } = e.nativeEvent.layout;
              const less = shown.current - height;
              shown.current = height;
              if (roomy && less > 0) list.current?.scrollTo({ y: scroll.current.y + less, animated: false });
            }}
            onContentSizeChange={(_w, height) => {
              const { y, height: before, hold } = scroll.current;
              scroll.current = { y, height, hold: false };
              if (find) return;
              if (hold) list.current?.scrollTo({ y: y + height - before, animated: false });
              else list.current?.scrollToEnd({ animated: true });
            }}>
            <View ref={content} collapsable={false} style={s.turns}>
            {more && <View style={s.earlier}>
              <Button label={fetching ? 'loading…' : '↑ earlier messages'} accessibilityLabel="Earlier messages" disabled={fetching}
                onPress={() => { feedback('tick'); if (thread.current) void loadEarlier(thread.current); }} />
            </View>}
            {turns.map((turn, i) => <View key={chat.first + i} style={s.turn}>
              <Text selectable style={s.prompt}><Text style={{ color: c.accent }}>❯ </Text>{turn.prompt}</Text>
              <Markdown text={turn.answer} sourceLines={turn.sourceLines} onAsk={archived || busy ? undefined : askAbout} feedback={feedback} saved={saved} find={find} onFound={showPiece}
                onAxe={dogears && thread.current ? source => void axe(source, chat.first + i) : undefined} />
              <View style={s.copyReply}><CopyButton text={turn.answer} label="copy reply" name="Copy reply" onCopy={() => feedback('press')} /></View>
            </View>)}
            {pending ? <View style={s.turn}>
              <Text style={s.prompt}><Text style={{ color: c.accent }}>❯ </Text>{pending}</Text>
              {steps.length > 0 && <Steps steps={steps} all={allSteps} onMore={() => setAllSteps(true)} />}
              {partial ? <Markdown text={partial} feedback={feedback} /> : null}
              {approval ? <View accessibilityLiveRegion="polite" style={s.ask}>
                <Text style={s.askHead}><Text style={{ color: c.amber }}>▲ </Text>{agent.toLowerCase()} wants to {verb(approval.tool)}</Text>
                <Text selectable style={s.askSummary}>{approval.summary}</Text>
                {!!approval.detail && <ScrollView style={s.askDetail} nestedScrollEnabled>
                  <Text selectable style={s.askDetailText}>{approval.detail}</Text>
                </ScrollView>}
                {unconfirmed && <Text accessibilityLiveRegion="polite" style={s.askNote}>Face ID didn’t confirm it’s you, so nothing ran. Tap allow to try again.</Text>}
                <View style={s.askButtons}>
                  <KeyButton label="deny" accessibilityLabel="Deny" disabled={answering}
                    onTouch={() => feedback('press')} onPress={() => void answer(false)} />
                  <KeyButton label="allow" tone="accent" accessibilityLabel="Allow" disabled={answering} busy={answering}
                    onTouch={() => feedback('press')} onPress={() => void answer(true)} />
                </View>
              </View>
              : partial ? <View style={s.working}><Spinner /><Text style={s.sub}>{agent.toLowerCase()} is writing…</Text></View>
              : <>
                <View style={s.working}><Spinner /><Text style={s.sub}>{agent.toLowerCase()} is working…</Text></View>
                <Thinking />
              </>}
            </View> : null}
            {!!left && <View style={s.queue}>
              <Text style={s.sub}><Text style={{ color: c.red }}>▲ </Text>{agent.toLowerCase()} couldn’t answer this one</Text>
              <Waiting text={left} disabled={false} onEdit={() => { feedback('press'); putBack(left); setLeft(''); }}
                onRemove={() => { feedback('press'); setLeft(''); }} />
            </View>}
            {waiting && <View accessibilityLabel="Messages waiting" style={s.queue}>
              <Text style={s.sub}>{held ? <><Text style={{ color: c.amber }}>▲ </Text>{queue!.length} on hold, not sent yet</>
                : working ? `up next · ${queue!.length}` : 'waiting for another agent to finish'}</Text>
              {queue!.map(item => <Waiting key={item.id} text={item.text} disabled={changing || archived}
                onEdit={() => void takeBack(item, true)} onRemove={() => void takeBack(item, false)} />)}
              {held && !archived && <Button label={queue!.length === 1 ? 'send it' : 'send them'} tone="accent" accessibilityLabel="Send waiting messages"
                disabled={changing} style={{ alignSelf: 'flex-start' }} onPress={() => void resume()} />}
            </View>}
            </View>
          </ScrollView>}
      </View>}
      {!!error && <View accessibilityLiveRegion="polite" style={s.note}>
        <Text style={[s.noteText, { color: c.red }]}>▲ {error}</Text>
        <Pressable hitSlop={12} onPress={clearHints} accessibilityRole="button" accessibilityLabel="Dismiss message">
          <Text style={s.dismiss}>✕</Text>
        </Pressable>
      </View>}
      {archived ? <View style={s.closed}>
        {ears}
        <Text style={[s.sub, s.flex]}>In history. Reopen it to keep going where it left off.</Text>
        <KeyButton label="reopen" tone="accent" accessibilityLabel="Reopen session" busy={moving}
          onTouch={() => feedback('press')} onPress={() => void reopen()} />
      </View>
      : <View style={[s.composer, writing && s.open, !writing && !!ears && { paddingLeft: 6 }]}>
        {!writing && ears}
        <TextInput testID="draft" value={draft} onChangeText={text => { setDraft(text); if (error) setError(''); }}
          ref={input} onFocus={() => slide(true)}
          // Wait a beat, so a tap on Send lands before the box moves back down.
          onBlur={() => setTimeout(() => { if (alive.current && !input.current?.isFocused()) slide(false); }, 120)}
          multiline editable={!sending} scrollEnabled={writing || roomy} placeholder={(working && queue ? 'queue for ' : 'message ') + agent.toLowerCase()}
          placeholderTextColor={c.faint} selectionColor={c.accent} keyboardAppearance="dark"
          accessibilityLabel={'Message ' + agent} style={[s.input, roomy && { maxHeight: 220 }, writing && s.inputOpen]} />
        <View style={[s.actions, writing && s.actionsOpen]}>
          {writing && <KeyButton label="done" accessibilityLabel="Hide keyboard"
            onTouch={() => feedback('press')} onPress={() => Keyboard.dismiss()} />}
          {draft.length > MAX_PROMPT && <Text style={s.over}>{draft.length.toLocaleString()} / 12,000</Text>}
          <KeyButton label={working && queue ? 'queue' : 'send'} tone="accent" small={!writing} accessibilityLabel="Send"
            disabled={!canSend} busy={sending} onTouch={() => feedback('press')} onPress={() => void send()} />
        </View>
      </View>}
    </AboveKeyboard>
  );
}

// A message that wasn't sent yet, to change or drop.
function Waiting({ text, disabled, onEdit, onRemove }: { text: string; disabled: boolean; onEdit: () => void; onRemove: () => void }) {
  return <View style={s.waiting}>
    <Text numberOfLines={3} style={[s.prompt, s.flex, { color: c.soft }]}><Text style={{ color: c.faint }}>❯ </Text>{text}</Text>
    <Button label="edit" accessibilityLabel={'Edit waiting message: ' + text} disabled={disabled} style={s.small} onPress={onEdit} />
    <Button label="✕" accessibilityLabel={'Remove waiting message: ' + text} disabled={disabled} style={s.small} onPress={onRemove} />
  </View>;
}

// The last few things the agent did, newest last; the rest behind "earlier".
const SHOWN_STEPS = 4;
function Steps({ steps, all, onMore }: { steps: string[]; all: boolean; onMore: () => void }) {
  const hidden = all ? 0 : Math.max(0, steps.length - SHOWN_STEPS);
  return (
    <View accessibilityLabel={'Steps so far: ' + steps.join(', ')} style={s.steps}>
      {hidden > 0 && <Pressable accessibilityRole="button" accessibilityLabel={`Show ${hidden} earlier steps`} onPress={onMore} hitSlop={6}>
        <Text style={s.stepMore}>+ {hidden} earlier</Text>
      </Pressable>}
      {steps.slice(hidden).map((step, i) =>
        <Text key={hidden + i} numberOfLines={1} style={s.step}><Text style={{ color: c.faint }}>▸ </Text>{step}</Text>)}
    </View>
  );
}

// What the agent is asking to do, in a few words.
function verb(tool: string) {
  if (tool === 'Bash') return 'run a command';
  if (tool === 'Write') return 'write a file';
  if (tool === 'Edit' || tool === 'MultiEdit' || tool === 'NotebookEdit') return 'edit a file';
  if (tool === 'WebFetch') return 'fetch a web page';
  if (tool === 'Patch') return 'change files';
  return 'use ' + tool;
}

const s = StyleSheet.create({  flex: { flex: 1 },
  header: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 10, gap: 6 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 30 },
  back: { minHeight: 36, justifyContent: 'center', paddingRight: 16, marginRight: 'auto' },
  backText: { fontFamily: f.strong, fontSize: 17, lineHeight: 24, color: c.soft },
  agent: { flexShrink: 1, fontFamily: f.medium, fontSize: 13 },
  ears: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 38, paddingHorizontal: 10, borderWidth: 1, borderColor: c.line, borderRadius: 6 },
  earCount: { fontFamily: f.strong, fontSize: 13, color: c.muted },
  title: { fontFamily: f.strong, fontSize: 15, lineHeight: 20, color: c.text },
  rename: { flex: 1, borderBottomWidth: 1, borderBottomColor: c.accent, paddingVertical: 2 },
  times: { fontFamily: f.regular, fontSize: 12, color: c.muted, marginLeft: 24, marginTop: -4 },
  closed: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12,
    borderTopWidth: 1, borderTopColor: c.line, backgroundColor: c.panel },
  main: { flex: 1, overflow: 'hidden', minHeight: 0 },
  hero: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  sub: { color: c.muted, fontFamily: f.regular, fontSize: 13, lineHeight: 20 },
  messages: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 24 },
  // Lines stay a comfortable length on a wide screen.
  column: { width: '100%', maxWidth: 860, alignSelf: 'center' },
  turns: { gap: 22 },
  earlier: { flexDirection: 'row', justifyContent: 'center' },
  copyReply: { flexDirection: 'row', paddingLeft: 17 },
  turn: { gap: 8 },
  queue: { gap: 8, borderLeftWidth: 2, borderLeftColor: c.line, paddingLeft: 12 },
  waiting: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  small: { minHeight: 34, paddingHorizontal: 10 },
  prompt: { fontFamily: f.medium, fontSize: 14, lineHeight: 21, color: c.text },
  ask: { marginLeft: 17, borderWidth: 1, borderColor: c.amber, borderRadius: 8, padding: 12, gap: 8, backgroundColor: c.panel },
  askHead: { fontFamily: f.strong, fontSize: 14, color: c.text },
  askSummary: { fontFamily: f.medium, fontSize: 13, color: c.text, backgroundColor: c.raised, borderRadius: 4, padding: 8 },
  askDetail: { maxHeight: 180 },
  askDetailText: { fontFamily: f.regular, fontSize: 12, lineHeight: 18, color: c.soft },
  steps: { marginLeft: 17, gap: 2 },
  step: { fontFamily: f.regular, fontSize: 12, lineHeight: 18, color: c.soft },
  stepMore: { fontFamily: f.medium, fontSize: 12, lineHeight: 18, color: c.faint },
  askNote: { fontFamily: f.regular, fontSize: 12, lineHeight: 18, color: c.amber },
  askButtons: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
  working: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 17 },
  note: { marginHorizontal: 18, flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 6 },
  noteText: { flex: 1, color: c.muted, fontSize: 12, fontFamily: f.medium, lineHeight: 18 },
  dismiss: { fontFamily: f.medium, fontSize: 15, color: c.muted, paddingHorizontal: 4 },
  composer: { borderColor: c.line, borderWidth: 1, backgroundColor: c.frame, marginHorizontal: 14, marginTop: 6, marginBottom: 10,
    borderRadius: 8, paddingLeft: 14, paddingRight: 6, paddingVertical: 6, flexDirection: 'row', alignItems: 'flex-end', gap: 10 },
  open: { flex: 1, flexDirection: 'column', alignItems: 'stretch', marginTop: 10, paddingRight: 10, paddingBottom: 10,
    borderColor: c.accent },
  input: { flex: 1, fontFamily: f.regular, color: c.text, fontSize: 15, lineHeight: 21, maxHeight: 79,
    paddingTop: 8, paddingBottom: 8, outlineWidth: 0 },
  inputOpen: { maxHeight: undefined, fontSize: 17, lineHeight: 25, textAlignVertical: 'top' },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  actionsOpen: { justifyContent: 'space-between', marginTop: 'auto' },
  over: { fontFamily: f.medium, fontSize: 12, color: c.red },
});
