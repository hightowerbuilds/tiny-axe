import React, { useState } from 'react';
import {
  ActivityIndicator, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View,
} from 'react-native';
import { colors as c, fonts as f, STATE_ORDER, stateLook } from './theme';
import { PROVIDERS, type Folder, type Pair, type ProviderId, type ProviderStatus, type SessionInfo } from './protocol';
import { ago, providerColor, providerName, type Ask } from './sessions';
import AsciiAxe from './AsciiAxe';
import FolderSheet from './FolderSheet';
import Pairing from './Pairing';
import { Button, Rule, StateGlyph } from './Term';

type Props = {
  ask: Ask;
  pair: Pair | null;
  host: string;
  haptics: boolean;
  sessions: SessionInfo[];
  loading: boolean;
  // The session open beside the list, on an iPad.
  current?: string;
  error: string;
  providers: ProviderStatus[] | null;
  providersError: string;
  folders: Folder[] | null;
  // Why the folders couldn't be loaded; a bridge too old to have any is not an error.
  foldersError: string;
  onLoadFolders: () => Promise<void>;
  start?: { name: string; path: string };
  onAdd: (code: string, name: string) => Promise<void>;
  onRefresh: () => void;
  onLoadProviders: () => void;
  onOpen: (session: SessionInfo) => void;
  onNew: (provider: ProviderId, folder?: Folder) => void;
  // Moves a session to History. Missing when the bridge keeps no history.
  onArchive?: (session: SessionInfo) => void;
  onSettings: () => void;
};

export default function Home(props: Props) {
  const { pair, host, sessions, loading, error } = props;
  const [choosing, setChoosing] = useState(false);
  // The row whose "move to history" button is showing, after a long press.
  const [holding, setHolding] = useState<string | null>(null);
  if (!pair) return (
    <ScrollView contentContainerStyle={s.content}>
      <AsciiAxe />
      <Text style={s.title}><Text style={s.caret}>❯ </Text>put your agents to work</Text>
      <Text style={s.body}>Tiny Axe drives Claude, Codex and Gemini on your own computer. Pair it once, then start sessions from here.</Text>
      <Rule label="sign in to a computer" />
      <Pairing onAdd={props.onAdd} haptics={props.haptics} first />
    </ScrollView>
  );

  function choose() {
    setChoosing(true);
    props.onLoadProviders();
  }
  // A session waiting for your OK on a tool call needs you, even though its agent is working.
  const groupOf = (x: SessionInfo) => x.waiting ? 'failed' : x.state;
  const groups = STATE_ORDER.map(state => ({ state, items: sessions.filter(x => groupOf(x) === state) }))
    .filter(g => g.items.length);
  return (
    <View style={s.flex}>
      <ScrollView contentContainerStyle={s.content}
        refreshControl={<RefreshControl refreshing={loading && sessions.length > 0} onRefresh={props.onRefresh} tintColor={c.accent} />}>
        <View style={s.head}>
          <Text accessibilityRole="header" style={s.title}>sessions</Text>
          <Button tone="accent" label="+ new" accessibilityLabel="New session" onPress={choose} />
        </View>
        {!!error && <Text accessibilityLiveRegion="polite" style={[s.body, { color: c.red }]}>▲ {error}</Text>}
        {loading && !sessions.length ? <AsciiAxe />
        : !sessions.length ? <View style={s.empty}>
            <AsciiAxe />
            <Text style={s.emptyTitle}><Text style={s.caret}>❯ </Text>no sessions yet</Text>
            <Text style={s.body}>Start one to put an agent to work on {host || 'your computer'}. It keeps going when you leave.</Text>
          </View>
        : groups.map(({ state, items }) => <View key={state} style={s.group}>
            <Rule label={stateLook[state].label + ' · ' + items.length} />
            {items.map(session => <Row key={session.id} session={session} current={session.id === props.current} holding={holding === session.id}
              onPress={() => { setHolding(null); props.onOpen(session); }}
              onHold={props.onArchive && session.state !== 'working' ? () => setHolding(session.id) : undefined}
              onArchive={() => { setHolding(null); props.onArchive?.(session); }} onCancel={() => setHolding(null)} />)}
          </View>)}
      </ScrollView>
      {choosing && <AgentSheet {...props} close={() => setChoosing(false)}
        pick={(id, folder) => { setChoosing(false); props.onNew(id, folder); }} />}
    </View>
  );
}

function Row({ session, current, holding, onPress, onHold, onArchive, onCancel }: {
  session: SessionInfo; current: boolean; holding: boolean; onPress: () => void; onHold?: () => void; onArchive: () => void; onCancel: () => void;
}) {
  const agent = providerName(session.provider);
  const count = session.turns + (session.turns === 1 ? ' msg' : ' msgs');
  const label = session.waiting ? 'waiting for your OK' : stateLook[session.state].label;
  if (holding) return (
    <View style={[s.row, { alignItems: 'center', backgroundColor: c.raised }]}>
      <Text numberOfLines={1} style={[s.rowTitle, s.flex]}>{session.title}</Text>
      <Button label="cancel" accessibilityLabel="Keep in sessions" onPress={onCancel} />
      <Button tone="accent" label="→ history" accessibilityLabel={'Move ' + session.title + ' to history'} onPress={onArchive} />
    </View>
  );
  return (
    <Pressable accessibilityRole="button" onPress={onPress} onLongPress={onHold} delayLongPress={450}
      accessibilityHint={onHold ? 'Press and hold to move it to history' : undefined}
      accessibilityLabel={`${session.title}, ${agent}${session.folder ? ', in ' + session.folder : ''}, ${label}, ${count}`}
      style={({ pressed }) => [s.row, (pressed || current) && { backgroundColor: c.raised }]}>
      <StateGlyph state={session.waiting ? 'failed' : session.state} />
      <View style={s.flex}>
        <Text numberOfLines={1} style={[s.rowTitle, session.state === 'idle' && { color: c.soft }]}>{session.title}</Text>
        <Text numberOfLines={1} style={s.meta}>
          <Text style={{ color: providerColor[session.provider] }}>{agent.toLowerCase()}</Text>
          {session.folder ? <Text style={{ color: c.soft }}> · {session.folder}</Text> : null} · {count}
          {session.waiting ? <Text style={{ color: c.amber }}> · approve ›</Text> : null}
          {session.queued ? ` · ${session.queued} queued` : ''}
        </Text>
      </View>
      <Text style={s.meta}>{ago(session.updated)}</Text>
    </Pressable>
  );
}

function AgentSheet({ ask, host, providers, providersError, folders, foldersError, onLoadFolders, start, onLoadProviders, onSettings, close, pick }:
  Props & { close: () => void; pick: (id: ProviderId, folder?: Folder) => void }) {
  // Picking an agent leads on to picking where it works.
  const [agent, setAgent] = useState<ProviderId | null>(null);
  if (agent) return <FolderSheet ask={ask} host={host} agent={agent} folders={folders ?? []} start={start} close={close}
    problem={foldersError} retry={onLoadFolders}
    back={() => setAgent(null)} pick={folder => pick(agent, folder)} />;
  return (
    <Modal animationType="slide" transparent onRequestClose={close}>
      <View style={s.backdrop}>
        <Pressable accessibilityLabel="Dismiss" onPress={close} style={StyleSheet.absoluteFill} />
        <View style={s.sheet}>
          <View style={s.head}>
            <Text accessibilityRole="header" style={s.title}>new session</Text>
            <Button label="esc" accessibilityLabel="Close" onPress={close} />
          </View>
          <Text style={s.body}>Choose an agent on your computer.</Text>
          {!providers && !providersError && <ActivityIndicator color={c.accent} />}
          {!!providersError && <View style={s.head}>
            <Text style={[s.body, s.flex, { color: c.red }]}>▲ {providersError}</Text>
            <Button label="retry" onPress={onLoadProviders} />
          </View>}
          {providers && PROVIDERS.map(({ id, name }) => {
            const info = providers.find(p => p.id === id);
            const ready = !!info?.signedIn && info.chat;
            const note = !info?.installed ? 'not installed on your computer'
              : !info.signedIn ? 'sign in on your computer' : !info.chat ? 'chat coming soon' : info.detail;
            return <Pressable key={id} accessibilityRole="button" accessibilityLabel={name}
              accessibilityState={{ disabled: !ready }} disabled={!ready}
              onPress={() => folders ? setAgent(id) : pick(id)}
              style={({ pressed }) => [s.agent, pressed && { backgroundColor: c.raised }, !ready && { opacity: 0.45 }]}>
              <Text style={[s.dot, { color: providerColor[id] }]}>●</Text>
              <View style={s.flex}>
                <Text style={s.rowTitle}>{name.toLowerCase()}</Text>
                <Text style={s.meta}>{note}</Text>
              </View>
              {ready && <Text style={s.meta}>↵</Text>}
            </Pressable>;
          })}
          <Pressable accessibilityRole="button" onPress={() => { close(); onSettings(); }} hitSlop={8}>
            <Text style={s.link}>connect agents in settings ›</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 18, paddingBottom: 32, gap: 14 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  title: { fontFamily: f.strong, fontSize: 17, color: c.text },
  caret: { color: c.accent },
  body: { fontFamily: f.regular, fontSize: 13, color: c.soft, lineHeight: 20 },
  group: { gap: 2 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 10, paddingHorizontal: 8, borderRadius: 6 },
  rowTitle: { fontFamily: f.medium, fontSize: 14, lineHeight: 20, color: c.text },
  meta: { fontFamily: f.regular, fontSize: 12, color: c.muted, marginTop: 2 },
  empty: { gap: 8, marginTop: 18, padding: 16, borderWidth: 1, borderColor: c.line, borderStyle: 'dashed', borderRadius: 8 },
  emptyTitle: { fontFamily: f.strong, fontSize: 15, color: c.text },
  backdrop: { flex: 1, backgroundColor: '#000000AA', justifyContent: 'flex-end', alignItems: 'center' },
  sheet: { width: '100%', maxWidth: 540, borderTopLeftRadius: 14, borderTopRightRadius: 14, backgroundColor: c.panel,
    borderWidth: 1, borderColor: c.line, padding: 20, paddingBottom: 40, gap: 12 },
  agent: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderColor: c.line, borderRadius: 8, padding: 12 },
  dot: { fontSize: 14, fontFamily: f.strong },
  link: { fontFamily: f.medium, fontSize: 13, color: c.accent, padding: 6, textAlign: 'center' },
});
