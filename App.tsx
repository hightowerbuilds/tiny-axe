import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import { MessagesSquare, Settings as Gear } from 'lucide-react-native';
import { DMSans_400Regular } from '@expo-google-fonts/dm-sans/400Regular';
import { DMSans_500Medium } from '@expo-google-fonts/dm-sans/500Medium';
import { DMSans_700Bold } from '@expo-google-fonts/dm-sans/700Bold';
import { Fraunces_600SemiBold } from '@expo-google-fonts/fraunces/600SemiBold';
import Home from './src/Home';
import Session from './src/Session';
import Settings from './src/Settings';
import { colors as c, fonts as f, vibrate } from './src/theme';
import { savedPair, exchange } from './src/client';
import type { Pair, ProviderStatus, Request, SessionInfo, Turn } from './src/protocol';
import { upsert, type OpenSession } from './src/sessions';

type Tab = 'sessions' | 'settings';

export default function App() {
  const [loaded, error] = useFonts({
    DMRegular: DMSans_400Regular, DMMedium: DMSans_500Medium,
    DMBold: DMSans_700Bold, Fraunces: Fraunces_600SemiBold,
  });
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <View style={s.background}>
        {loaded || error ? <Shell /> : <ActivityIndicator color={c.ink} />}
      </View>
    </SafeAreaProvider>
  );
}

function message(err: unknown, fallback: string) {
  return err instanceof Error ? err.message : fallback;
}

function Shell() {
  const [pair, setPair] = useState<Pair | null>(null);
  const [ready, setReady] = useState(false);
  const [haptics, setHaptics] = useState(true);
  const [tab, setTab] = useState<Tab>('sessions');
  const [open, setOpen] = useState<OpenSession | null>(null);
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [history, setHistory] = useState<Record<string, Turn[]>>({});
  const [host, setHost] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [providers, setProviders] = useState<ProviderStatus[] | null>(null);
  const [providersError, setProvidersError] = useState('');
  const current = useRef(pair);
  current.current = pair;
  const inflight = useRef(new Set<AbortController>());

  useEffect(() => {
    let alive = true;
    savedPair().then(saved => { if (alive) setPair(saved); })
      .catch(() => setError('Couldn’t restore the builder connection. Pair again in Settings.'))
      .finally(() => { if (alive) setReady(true); });
    return () => {
      alive = false;
      inflight.current.forEach(controller => controller.abort());
    };
  }, []);

  // Each request belongs to the pairing it started with. Answers for an older pairing are dropped.
  async function ask(body: Request) {
    const target = current.current;
    if (!target) throw new Error('Pair a builder first.');
    const controller = new AbortController();
    inflight.current.add(controller);
    try {
      const reply = await exchange(target, body, controller);
      return current.current === target ? reply : null;
    } finally {
      inflight.current.delete(controller);
    }
  }

  async function refreshSessions() {
    if (!current.current) return;
    setLoading(true);
    setError('');
    try {
      const reply = await ask({ kind: 'sessions' });
      if (reply?.kind === 'sessions') { setSessions(reply.sessions); setHost(reply.host); }
    } catch (err) {
      setError(message(err, 'Couldn’t load sessions from your builder.'));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    if (ready && pair && tab === 'sessions' && !open) void refreshSessions();
  }, [ready, pair, tab, open]);

  async function loadProviders(fresh = false) {
    if (!current.current || (providers && !fresh)) return;
    setProvidersError('');
    if (fresh) setProviders(null);
    try {
      const reply = await ask({ kind: 'providers' });
      if (reply?.kind === 'providers') setProviders(reply.providers);
    } catch (err) {
      setProvidersError(message(err, 'Couldn’t check the agents on your builder.'));
    }
  }

  function changePair(next: Pair | null) {
    setPair(next);
    setSessions([]);
    setHistory({});
    setProviders(null);
    setHost('');
    setError('');
    setOpen(null);
    setTab('sessions');
  }

  async function openSession(info: SessionInfo) {
    if (haptics) vibrate('tick');
    setOpen({ key: info.id, id: info.id, provider: info.provider, title: info.title });
    if (!pair || history[info.id]) return;
    try {
      const reply = await ask({ kind: 'session', thread: info.id });
      if (reply?.kind === 'session') setHistory(old => ({ ...old, [info.id]: reply.turns }));
    } catch (err) {
      setOpen(null);
      setError(message(err, 'Couldn’t open that session.'));
      void refreshSessions();
    }
  }

  function recordTurn(thread: string, turn: Turn) {
    if (!open) return;
    setHistory(old => ({ ...old, [thread]: [...(old[thread] ?? []), turn] }));
    setSessions(list => upsert(list, thread, open.provider, turn));
  }

  function select(next: Tab) {
    if (haptics) vibrate('tick');
    setTab(next);
  }

  if (!ready) return <ActivityIndicator color={c.ink} />;
  return (
    <SafeAreaView style={s.page} edges={['top', 'bottom', 'left', 'right']}>
      {open ? <Session key={open.key} pair={pair} session={open} haptics={haptics}
          history={open.id ? history[open.id] : undefined} onBack={() => setOpen(null)} onTurn={recordTurn} />
      : <>
        <View style={s.flex}>
          {tab === 'sessions'
            ? <Home pair={pair} host={host} sessions={sessions} loading={loading} error={error}
                providers={providers} providersError={providersError} onRefresh={() => void refreshSessions()}
                onLoadProviders={() => void loadProviders()} onOpen={info => void openSession(info)}
                onNew={provider => setOpen({ key: 'new-' + Date.now(), provider })} onSettings={() => select('settings')} />
            : <Settings pair={pair} host={host} onChange={changePair} haptics={haptics} setHaptics={setHaptics}
                providers={providers} providersError={providersError} onLoadProviders={fresh => void loadProviders(fresh)} />}
        </View>
        <View style={s.tabs} accessibilityRole="tablist">
          {([['sessions', 'Sessions', MessagesSquare], ['settings', 'Settings', Gear]] as const).map(([id, label, Icon]) =>
            <Pressable key={id} accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected: tab === id }}
              onPress={() => select(id)} style={s.tab}>
              <Icon size={23} color={tab === id ? c.green : c.mutedLight} strokeWidth={tab === id ? 2.3 : 2} />
              <Text style={[s.tabText, tab === id && { color: c.green }]}>{label}</Text>
            </Pressable>)}
        </View>
      </>}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  background: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#E5E8DF' },
  page: { flex: 1, width: '100%', maxWidth: 540, backgroundColor: c.paper },
  flex: { flex: 1 },
  tabs: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: c.line, paddingTop: 8, paddingBottom: 4 },
  tab: { flex: 1, alignItems: 'center', gap: 3, paddingVertical: 4 },
  tabText: { fontFamily: f.strong, fontSize: 12, color: c.mutedLight },
});
