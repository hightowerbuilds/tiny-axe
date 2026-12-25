import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors as c, fonts as f } from './theme';
import type { SessionInfo } from './protocol';
import { providerColor, providerName, type Ask } from './sessions';
import { stamp } from './time';
import { Rule } from './Term';

type Props = {
  ask: Ask;
  host: string;
  onOpen: (session: SessionInfo) => void;
};

// Sessions moved out of the list. Each keeps its conversation with the agent, so reopening
// one picks up where it left off.
export default function History({ ask, host, onOpen }: Props) {
  const [sessions, setSessions] = useState<SessionInfo[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function load() {
    setLoading(true);
    setError('');
    try {
      const reply = await ask({ kind: 'history' });
      if (reply?.kind === 'history') setSessions(reply.sessions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t load the history from your computer.');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void load(); }, []);

  return (
    <ScrollView contentContainerStyle={s.content}
      refreshControl={<RefreshControl refreshing={loading && !!sessions?.length} onRefresh={() => void load()} tintColor={c.accent} />}>
      <Text accessibilityRole="header" style={s.title}>history</Text>
      {!!error && <Text accessibilityLiveRegion="polite" style={[s.body, { color: c.red }]}>▲ {error}</Text>}
      {sessions === null ? (!error && <ActivityIndicator color={c.accent} style={{ marginTop: 30 }} />)
      : !sessions.length ? <View style={s.empty}>
          <Text style={s.emptyTitle}><Text style={{ color: c.accent }}>❯ </Text>nothing in history</Text>
          <Text style={s.body}>Press and hold a session, or open it, to move it here. You can reopen it on {host || 'your computer'} any time.</Text>
        </View>
      : <View style={s.group}>
          <Rule label={'closed · ' + sessions.length} />
          {sessions.map(session => <Row key={session.id} session={session} onPress={() => onOpen(session)} />)}
        </View>}
    </ScrollView>
  );
}

function Row({ session, onPress }: { session: SessionInfo; onPress: () => void }) {
  const agent = providerName(session.provider);
  const count = session.turns + (session.turns === 1 ? ' msg' : ' msgs');
  const started = session.started ? stamp(session.started) : '';
  const ended = session.ended ? stamp(session.ended) : '';
  return (
    <Pressable accessibilityRole="button" onPress={onPress}
      accessibilityLabel={`${session.title}, ${agent}${session.folder ? ', in ' + session.folder : ''}, ${count}, started ${started}, ended ${ended}`}
      style={({ pressed }) => [s.row, pressed && { backgroundColor: c.raised }]}>
      <Text style={s.glyph}>◌</Text>
      <View style={s.flex}>
        <Text numberOfLines={1} style={s.rowTitle}>{session.title}</Text>
        <Text numberOfLines={1} style={s.meta}>
          <Text style={{ color: providerColor[session.provider] }}>{agent.toLowerCase()}</Text>
          {session.folder ? <Text style={{ color: c.soft }}> · {session.folder}</Text> : null} · {count}
        </Text>
        <Text numberOfLines={1} style={s.meta}>started {started} · ended {ended}</Text>
      </View>
      <Text style={s.meta}>›</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 18, paddingBottom: 32, gap: 14 },
  title: { fontFamily: f.strong, fontSize: 17, color: c.text },
  body: { fontFamily: f.regular, fontSize: 13, color: c.soft, lineHeight: 20 },
  empty: { gap: 8, marginTop: 4, padding: 16, borderWidth: 1, borderColor: c.line, borderStyle: 'dashed', borderRadius: 8 },
  emptyTitle: { fontFamily: f.strong, fontSize: 15, color: c.text },
  group: { gap: 2 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 10, paddingHorizontal: 8, borderRadius: 6 },
  glyph: { fontFamily: f.strong, width: 16, lineHeight: 20, textAlign: 'center', color: c.faint },
  rowTitle: { fontFamily: f.medium, fontSize: 14, lineHeight: 20, color: c.soft },
  meta: { fontFamily: f.regular, fontSize: 12, color: c.muted, marginTop: 2 },
});
