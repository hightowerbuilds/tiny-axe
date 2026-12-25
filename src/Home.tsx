import React, { useState } from 'react';
import {
  ActivityIndicator, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View,
} from 'react-native';
import { colors as c, fonts as f, STATE_ORDER, stateLook } from './theme';
import { PROVIDERS, type Folder, type Pair, type ProviderId, type ProviderStatus, type SessionInfo } from './protocol';
import { ago, providerColor, providerName } from './sessions';
import Pairing from './Pairing';
import { Button, Rule, StateGlyph } from './Term';

type Props = {
  pair: Pair | null;
  host: string;
  haptics: boolean;
  sessions: SessionInfo[];
  loading: boolean;
  error: string;
  providers: ProviderStatus[] | null;
  providersError: string;
  folders: Folder[] | null;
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
        refreshControl={<RefreshControl refreshing={loading && sessions.length > 0} onRefresh={props.onRefresh} tintColor={c.orange} />}>
        <View style={s.head}>
          <Text accessibilityRole="header" style={s.title}>sessions</Text>
          <Button tone="accent" label="+ new" accessibilityLabel="New session" onPress={choose} />
        </View>
        {!!error && <Text accessibilityLiveRegion="polite" style={[s.body, { color: c.red }]}>▲ {error}</Text>}
        {loading && !sessions.length ? <ActivityIndicator color={c.orange} style={{ marginTop: 30 }} />
        : !sessions.length ? <View style={s.empty}>
            <Text style={s.emptyTitle}><Text style={s.caret}>❯ </Text>no sessions yet</Text>
            <Text style={s.body}>Start one to put an agent to work on {host || 'your computer'}. It keeps going when you leave.</Text>
          </View>
        : groups.map(({ state, items }) => <View key={state} style={s.group}>
            <Rule label={stateLook[state].label + ' · ' + items.length} />
            {items.map(session => <Row key={session.id} session={session} holding={holding === session.id}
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

function Row({ session, holding, onPress, onHold, onArchive, onCancel }: {
  session: SessionInfo; holding: boolean; onPress: () => void; onHold?: () => void; onArchive: () => void; onCancel: () => void;
}) {
  const agent = providerName(session.provider);
  const count = session.turns + (session.turns === 1 ? ' msg' : ' msgs');
  const label = session.waiting ? 'waiting for your OK' : stateLook[session.state].label;
  if (holding) return (
    <View style={[s.row, { backgroundColor: c.raised }]}>
      <Text numberOfLines={1} style={[s.rowTitle, s.flex]}>{session.title}</Text>
      <Button label="cancel" accessibilityLabel="Keep in sessions" onPress={onCancel} />
      <Button tone="accent" label="→ history" accessibilityLabel={'Move ' + session.title + ' to history'} onPress={onArchive} />
    </View>
  );
  return (
    <Pressable accessibilityRole="button" onPress={onPress} onLongPress={onHold} delayLongPress={450}
      accessibilityHint={onHold ? 'Press and hold to move it to history' : undefined}
      accessibilityLabel={`${session.title}, ${agent}${session.folder ? ', in ' + session.folder : ''}, ${label}, ${count}`}
      style={({ pressed }) => [s.row, pressed && { backgroundColor: c.raised }]}>
      <StateGlyph state={session.waiting ? 'failed' : session.state} />
      <View style={s.flex}>
        <Text numberOfLines={1} style={[s.rowTitle, session.state === 'idle' && { color: c.soft }]}>{session.title}</Text>
        <Text numberOfLines={1} style={s.meta}>
          <Text style={{ color: providerColor[session.provider] }}>{agent.toLowerCase()}</Text>
          {session.folder ? <Text style={{ color: c.soft }}> · {session.folder}</Text> : null} · {count}
          {session.waiting ? <Text style={{ color: c.amber }}> · approve ›</Text> : null}
        </Text>
      </View>
      <Text style={s.meta}>{ago(session.updated)}</Text>
    </Pressable>
  );
}

function AgentSheet({ providers, providersError, folders, onLoadProviders, onSettings, close, pick }:
  Props & { close: () => void; pick: (id: ProviderId, folder?: Folder) => void }) {
  // With project folders on the computer, picking an agent leads on to picking where it works.
  const [agent, setAgent] = useState<ProviderId | null>(null);
  if (agent) return <FolderSheet agent={agent} folders={folders ?? []} close={close}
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
          {!providers && !providersError && <ActivityIndicator color={c.orange} />}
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
              onPress={() => folders?.length ? setAgent(id) : pick(id)}
              style={({ pressed }) => [s.agent, pressed && { backgroundColor: c.raised }, !ready && { opacity: 0.45 }]}>
              <Text style={[s.dot, { color: providerColor[id] }]}>●</Text>
              <View style={s.flex}>
                <Text style={s.rowTitle}>{name.toLowerCase()}</Text>
                <Text style={s.meta}>{note}</Text>
              </View>
              {ready && <Text style={s.meta}>↵</Text>}
            </Pressable>;
          })}
          {providers && folders && !folders.length && <Text style={s.meta}>
            To let agents work in a project, run <Text style={{ color: c.soft }}>npm run bridge -- --allow ~/code/project</Text> on your computer.
          </Text>}
          <Pressable accessibilityRole="button" onPress={() => { close(); onSettings(); }} hitSlop={8}>
            <Text style={s.link}>connect agents in settings ›</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

function FolderSheet({ agent, folders, close, back, pick }:
  { agent: ProviderId; folders: Folder[]; close: () => void; back: () => void; pick: (folder?: Folder) => void }) {
  const name = providerName(agent).toLowerCase();
  const note = `${providerName(agent)} can read the folder on its own, and edit files and run commands there, each after your OK.`;
  return (
    <Modal animationType="slide" transparent onRequestClose={close}>
      <View style={s.backdrop}>
        <Pressable accessibilityLabel="Dismiss" onPress={close} style={StyleSheet.absoluteFill} />
        <View style={s.sheet}>
          <View style={s.head}>
            <Text accessibilityRole="header" style={s.title}>where should {name} work?</Text>
            <Button label="‹ back" accessibilityLabel="Back to agents" onPress={back} />
          </View>
          <Text style={s.body}>{note}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Just chat, no folder" onPress={() => pick()}
            style={({ pressed }) => [s.agent, pressed && { backgroundColor: c.raised }]}>
            <Text style={[s.dot, { color: c.faint }]}>○</Text>
            <View style={s.flex}>
              <Text style={s.rowTitle}>just chat</Text>
              <Text style={s.meta}>no folder, no tools</Text>
            </View>
            <Text style={s.meta}>↵</Text>
          </Pressable>
          {folders.map(folder => <Pressable key={folder.id} accessibilityRole="button"
            accessibilityLabel={'Work in ' + folder.name + (folder.ask === false ? ', runs without asking' : '')}
            onPress={() => pick(folder)} style={({ pressed }) => [s.agent, pressed && { backgroundColor: c.raised }]}>
            <Text style={[s.dot, { color: c.orange }]}>▸</Text>
            <View style={s.flex}>
              <Text style={s.rowTitle}>{folder.name}</Text>
              <Text numberOfLines={1} style={s.meta}>{folder.path}
                {folder.ask === false ? <Text style={{ color: c.amber }}> · runs without asking</Text> : null}</Text>
            </View>
            <Text style={s.meta}>↵</Text>
          </Pressable>)}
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
  caret: { color: c.orange },
  body: { fontFamily: f.regular, fontSize: 13, color: c.soft, lineHeight: 20 },
  group: { gap: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingHorizontal: 8, borderRadius: 6 },
  rowTitle: { fontFamily: f.medium, fontSize: 14, color: c.text },
  meta: { fontFamily: f.regular, fontSize: 12, color: c.muted, marginTop: 2 },
  empty: { gap: 8, marginTop: 18, padding: 16, borderWidth: 1, borderColor: c.line, borderStyle: 'dashed', borderRadius: 8 },
  emptyTitle: { fontFamily: f.strong, fontSize: 15, color: c.text },
  backdrop: { flex: 1, backgroundColor: '#000000AA', justifyContent: 'flex-end', alignItems: 'center' },
  sheet: { width: '100%', maxWidth: 540, borderTopLeftRadius: 14, borderTopRightRadius: 14, backgroundColor: c.panel,
    borderWidth: 1, borderColor: c.line, padding: 20, paddingBottom: 40, gap: 12 },
  agent: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderColor: c.line, borderRadius: 8, padding: 12 },
  dot: { fontSize: 14, fontFamily: f.strong },
  link: { fontFamily: f.medium, fontSize: 13, color: c.orange, padding: 6, textAlign: 'center' },
});
