import React, { useState } from 'react';
import {
  ActivityIndicator, Image, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View,
} from 'react-native';
import { ChevronRight, Plus, X } from 'lucide-react-native';
import { colors as c, fonts as f } from './theme';
import { PROVIDERS, type Pair, type ProviderId, type ProviderStatus, type SessionInfo } from './protocol';
import { ago, providerColor, providerName } from './sessions';

const icon = require('../assets/icon.png');
const mountains = require('../assets/alpine.png');

type Props = {
  pair: Pair | null;
  host: string;
  sessions: SessionInfo[];
  loading: boolean;
  error: string;
  providers: ProviderStatus[] | null;
  providersError: string;
  onRefresh: () => void;
  onLoadProviders: () => void;
  onOpen: (session: SessionInfo) => void;
  onNew: (provider: ProviderId) => void;
  onSettings: () => void;
};

export default function Home(props: Props) {
  const { pair, host, sessions, loading, error } = props;
  const [choosing, setChoosing] = useState(false);
  function choose() {
    setChoosing(true);
    if (pair) props.onLoadProviders();
  }
  return (
    <View style={s.flex}>
      <View style={s.header}>
        <Image source={icon} style={s.logo} />
        <Text style={s.name}>Tiny Axe</Text>
        <View style={s.flex} />
        <Pressable accessibilityRole="button" accessibilityLabel={pair ? 'Builder settings' : 'Pair a builder'}
          onPress={props.onSettings} style={s.pill}>
          <View style={[s.dot, pair && { backgroundColor: c.green }]} />
          <Text style={s.pillText}>{pair ? 'Builder' : 'Demo'}</Text>
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={s.content}
        refreshControl={pair ? <RefreshControl refreshing={loading && sessions.length > 0} onRefresh={props.onRefresh} tintColor={c.green} /> : undefined}>
        <Text style={s.title}>Sessions</Text>
        <Text style={s.body}>{pair ? (host ? 'On ' + host : 'On your builder') : 'Demo · replies stay on this phone'}</Text>
        <Pressable accessibilityRole="button" style={({ pressed }) => [s.button, pressed && s.pressed]} onPress={choose}>
          <Plus color="white" size={21} strokeWidth={2.4} /><Text style={s.white}>New session</Text>
        </Pressable>
        {!!error && <Text style={[s.body, { color: c.error }]}>{error}</Text>}
        {loading && !sessions.length ? <ActivityIndicator color={c.green} style={{ marginTop: 30 }} />
        : !sessions.length ? <View style={s.empty}>
            <Image source={mountains} resizeMode="contain" style={s.art} />
            <Text style={s.emptyTitle}>No sessions yet</Text>
            <Text style={[s.body, { textAlign: 'center' }]}>
              {pair ? 'Start one to talk to an agent on your builder.' : 'Start one to try Tiny Axe, or pair a builder in Settings.'}
            </Text>
          </View>
        : sessions.map(session => <Pressable key={session.id} accessibilityRole="button"
            accessibilityLabel={session.title + ', ' + providerName(session.provider) + ', ' + ago(session.updated)}
            onPress={() => props.onOpen(session)} style={({ pressed }) => [s.card, pressed && s.pressed]}>
            <View style={[s.mark, { backgroundColor: providerColor[session.provider] }]}>
              <Text style={s.markText}>{providerName(session.provider)[0]}</Text>
            </View>
            <View style={s.flex}>
              <Text numberOfLines={2} style={s.cardTitle}>{session.title}</Text>
              <Text style={s.meta}>{providerName(session.provider)}  ·  {session.turns} {session.turns === 1 ? 'message' : 'messages'}  ·  {ago(session.updated)}</Text>
            </View>
            <ChevronRight size={20} color={c.muted} />
          </Pressable>)}
      </ScrollView>
      {choosing && <AgentSheet {...props} close={() => setChoosing(false)}
        pick={id => { setChoosing(false); props.onNew(id); }} />}
    </View>
  );
}

function AgentSheet({ pair, providers, providersError, onLoadProviders, onSettings, close, pick }:
  Props & { close: () => void; pick: (id: ProviderId) => void }) {
  return (
    <Modal animationType="slide" transparent onRequestClose={close}>
      <View style={s.backdrop}>
        <Pressable accessibilityLabel="Dismiss" onPress={close} style={StyleSheet.absoluteFill} />
        <View style={s.sheet}>
          <View style={s.row}>
            <Text style={s.sheetTitle}>New session</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={10} style={s.close} onPress={close}>
              <X size={21} color={c.ink} />
            </Pressable>
          </View>
          <Text style={s.body}>{pair ? 'Choose an agent on your builder.' : 'Choose an agent. Demo replies stay on this phone.'}</Text>
          {pair && !providers && !providersError && <ActivityIndicator color={c.green} />}
          {!!providersError && <View style={s.row}>
            <Text style={[s.body, s.flex, { color: c.error }]}>{providersError}</Text>
            <Pressable onPress={onLoadProviders} hitSlop={8}><Text style={s.link}>Retry</Text></Pressable>
          </View>}
          {(!pair || providers) && PROVIDERS.map(({ id, name }) => {
            const info = providers?.find(p => p.id === id);
            const ready = !pair || (!!info?.signedIn && info.chat);
            const note = !pair ? 'Demo' : !info?.installed ? 'Not installed on your builder'
              : !info.signedIn ? 'Sign in on your builder' : !info.chat ? info.detail + ' · chat coming soon' : info.detail;
            return <Pressable key={id} accessibilityRole="button" accessibilityLabel={name}
              accessibilityState={{ disabled: !ready }} disabled={!ready} onPress={() => pick(id)}
              style={({ pressed }) => [s.agent, pressed && s.pressed, !ready && s.dim]}>
              <View style={[s.mark, { backgroundColor: providerColor[id] }]}><Text style={s.markText}>{name[0]}</Text></View>
              <View style={s.flex}>
                <Text style={s.cardTitle}>{name}</Text>
                <Text style={s.meta}>{note}</Text>
              </View>
              {ready && <ChevronRight size={20} color={c.muted} />}
            </Pressable>;
          })}
          {pair && <Pressable onPress={() => { close(); onSettings(); }} hitSlop={8}>
            <Text style={s.link}>Connect agents in Settings</Text>
          </Pressable>}
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 21, paddingTop: 13, paddingBottom: 6, gap: 10 },
  logo: { width: 36, height: 36, borderRadius: 10, borderWidth: 0.5, borderColor: '#24372822' },
  name: { fontSize: 25, color: c.ink, fontFamily: f.title, letterSpacing: -1 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: '#EDEFE6', borderWidth: 1,
    borderColor: '#DDE2D6', borderRadius: 30, paddingHorizontal: 12, minHeight: 37 },
  pillText: { color: c.ink, fontFamily: f.strong, fontSize: 14 },
  dot: { width: 8, height: 8, borderRadius: 8, backgroundColor: c.orange },
  content: { padding: 21, paddingBottom: 32, gap: 14 },
  title: { fontFamily: f.title, fontSize: 33, color: c.ink, letterSpacing: -1.2, marginTop: 4 },
  body: { fontFamily: f.regular, fontSize: 16, color: c.muted, lineHeight: 23 },
  button: { backgroundColor: c.green, minHeight: 54, borderRadius: 18, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'center', gap: 9, marginTop: 4, marginBottom: 6 },
  white: { color: 'white', fontFamily: f.strong, fontSize: 17 },
  pressed: { opacity: 0.8 },
  dim: { opacity: 0.5 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: c.white, borderWidth: 1, borderColor: c.line,
    borderRadius: 20, padding: 15, boxShadow: '0 2px 4px #24372908' },
  mark: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  markText: { color: 'white', fontFamily: f.strong, fontSize: 17 },
  cardTitle: { fontFamily: f.strong, fontSize: 16, color: c.ink, lineHeight: 22 },
  meta: { fontFamily: f.regular, fontSize: 13, color: c.muted, marginTop: 3 },
  empty: { alignItems: 'center', gap: 8, marginTop: 10 },
  art: { width: '100%', maxWidth: 360, height: 170 },
  emptyTitle: { fontFamily: f.title, fontSize: 24, color: c.ink },
  backdrop: { flex: 1, backgroundColor: '#0E271F66', justifyContent: 'flex-end', alignItems: 'center' },
  sheet: { width: '100%', maxWidth: 520, borderTopLeftRadius: 32, borderTopRightRadius: 32, backgroundColor: c.paper,
    padding: 25, paddingBottom: 44, gap: 14 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 11 },
  sheetTitle: { fontFamily: f.title, fontSize: 29, color: c.ink },
  close: { backgroundColor: '#E6E9DF', borderRadius: 30, padding: 9 },
  agent: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: c.white, borderWidth: 1, borderColor: c.line,
    borderRadius: 18, padding: 13 },
  link: { fontFamily: f.strong, textAlign: 'center', fontSize: 15, color: c.green, padding: 4 },
});
