import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import { JetBrainsMono_400Regular } from '@expo-google-fonts/jetbrains-mono/400Regular';
import { JetBrainsMono_500Medium } from '@expo-google-fonts/jetbrains-mono/500Medium';
import { JetBrainsMono_700Bold } from '@expo-google-fonts/jetbrains-mono/700Bold';
import Home from './src/Home';
import Session from './src/Session';
import History from './src/History';
import DogEars from './src/DogEars';
import Settings from './src/Settings';
import { colors as c, fonts as f, vibrate } from './src/theme';
import { addComputer, exchange, loadComputers, removeComputer, saveComputers, type Computers } from './src/client';
import { decodePair } from './src/protocol';
import type { Folder, Pair, ProviderStatus, Request, SessionInfo } from './src/protocol';
import type { OpenSession } from './src/sessions';

type Tab = 'sessions' | 'history' | 'dogears' | 'settings';
// While an agent works, the list checks back this often to catch it finishing.
const LIST_POLL_MS = 3500;

export default function App() {
  const [loaded, error] = useFonts({
    JetBrainsMono: JetBrainsMono_400Regular, JetBrainsMonoMedium: JetBrainsMono_500Medium,
    JetBrainsMonoBold: JetBrainsMono_700Bold,
  });
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <View style={s.background}>
        {loaded || error ? <Shell /> : <ActivityIndicator color={c.orange} />}
      </View>
    </SafeAreaProvider>
  );
}

function message(err: unknown, fallback: string) {
  return err instanceof Error ? err.message : fallback;
}

function Shell() {
  const [computers, setComputers] = useState<Computers>({ list: [], active: null });
  const pair = useMemo(() => computers.active ? decodePair(computers.active) : null, [computers.active]);
  const [ready, setReady] = useState(false);
  const [haptics, setHaptics] = useState(true);
  const [tab, setTab] = useState<Tab>('sessions');
  // The chat whose dog ears are showing, when opened from its axe.
  const [earsOf, setEarsOf] = useState<{ thread: string; title: string } | undefined>();
  const [open, setOpen] = useState<OpenSession | null>(null);
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [host, setHost] = useState('');
  const [online, setOnline] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [providers, setProviders] = useState<ProviderStatus[] | null>(null);
  const [providersError, setProvidersError] = useState('');
  // Project folders on the active computer. null when its bridge is too old to have them.
  const [folders, setFolders] = useState<Folder[] | null>(null);
  const [start, setStart] = useState<{ name: string; path: string } | undefined>();
  const current = useRef(pair);
  current.current = pair;
  const inflight = useRef(new Set<AbortController>());

  useEffect(() => {
    let alive = true;
    loadComputers().then(saved => { if (alive) setComputers(saved); })
      .catch(() => setError('Couldn’t restore your computers. Sign in to them again in Settings.'))
      .finally(() => { if (alive) setReady(true); });
    return () => {
      alive = false;
      inflight.current.forEach(controller => controller.abort());
    };
  }, []);

  // Each request belongs to the pairing it started with. Answers for an older pairing are dropped.
  async function ask(body: Request) {
    const target = current.current;
    if (!target) throw new Error('Sign in to a computer first.');
    const controller = new AbortController();
    inflight.current.add(controller);
    try {
      const reply = await exchange(target, body, controller);
      return current.current === target ? reply : null;
    } finally {
      inflight.current.delete(controller);
    }
  }

  async function refreshSessions(quiet = false) {
    if (!current.current) return;
    if (!quiet) { setLoading(true); setError(''); }
    try {
      const reply = await ask({ kind: 'sessions' });
      if (reply?.kind !== 'sessions') return;
      setSessions(reply.sessions);
      setHost(reply.host);
      setOnline(true);
      setError('');
    } catch (err) {
      setOnline(false);
      setError(message(err, 'Couldn’t load sessions from your computer.'));
    } finally {
      if (!quiet) setLoading(false);
    }
  }
  const home = ready && !!pair && tab === 'sessions' && !open;
  useEffect(() => { if (home) void refreshSessions(); }, [home, pair]);
  const anyWorking = sessions.some(x => x.state === 'working');
  useEffect(() => {
    if (!home || !anyWorking) return;
    const timer = setInterval(() => void refreshSessions(true), LIST_POLL_MS);
    return () => clearInterval(timer);
  }, [home, anyWorking]);

  async function loadProviders(fresh = false) {
    if (!current.current || (providers && !fresh)) return;
    setProvidersError('');
    if (fresh) setProviders(null);
    try {
      // Both before the agents show, so picking one always knows whether to ask for a folder.
      const [reply, list] = await Promise.all([ask({ kind: 'providers' }), ask({ kind: 'folders' }).catch(() => null)]);
      setFolders(list?.kind === 'folders' ? list.folders : null);
      setStart(list?.kind === 'folders' ? list.start : undefined);
      if (reply?.kind === 'providers') setProviders(reply.providers);
    } catch (err) {
      setProvidersError(message(err, 'Couldn’t check the agents on your computer.'));
    }
  }

  // The active computer reports its own name, which keeps the saved list up to date.
  useEffect(() => {
    const active = computers.list.find(x => x.code === computers.active);
    if (!host || !active || active.name === host) return;
    void store({ ...computers, list: computers.list.map(x => x === active ? { ...x, name: host } : x) });
  }, [host]);

  async function store(next: Computers) {
    await saveComputers(next);
    setComputers(next);
  }
  async function addOne(code: string, name: string) {
    await store(addComputer(computers, code, name));
    reset();
  }
  async function removeOne(code: string) {
    await store(removeComputer(computers, code));
    if (code === computers.active) reset();
  }
  function pickOne(code: string) {
    if (code === computers.active) return;
    void store({ ...computers, active: code });
    reset();
  }

  async function archive(info: SessionInfo) {
    if (haptics) vibrate('press');
    setSessions(list => list.filter(x => x.id !== info.id));
    try {
      await ask({ kind: 'archive', thread: info.id });
    } catch (err) {
      setError(message(err, 'Couldn’t move the session to history.'));
    }
    void refreshSessions(true);
  }

  function reset() {
    setSessions([]);
    setProviders(null);
    setFolders(null);
    setHost('');
    setOnline(null);
    setError('');
    setOpen(null);
    setEarsOf(undefined);
    setTab('sessions');
  }

  function select(next: Tab) {
    if (haptics) vibrate('tick');
    setEarsOf(undefined);
    setTab(next);
  }

  if (!ready) return <ActivityIndicator color={c.orange} />;
  const activeName = host || computers.list.find(x => x.code === computers.active)?.name;
  const status = !pair ? { color: c.faint, text: 'signed out' }
    : online === false ? { color: c.red, text: 'offline' }
    : online ? { color: c.green, text: 'online' } : { color: c.amber, text: 'connecting' };
  return (
    <SafeAreaView style={s.page} edges={['top', 'bottom', 'left', 'right']}>
      <Pressable style={s.status} accessibilityRole="button" disabled={!!open}
        accessibilityLabel={'Tiny Axe on ' + (pair ? host || 'your computer' : 'no computer') + ', ' + status.text + '. Switch computers'}
        onPress={() => select('settings')}>
        <Text style={s.brand}>tiny-axe</Text>
        <Text numberOfLines={1} style={s.host}>▸ {pair ? (activeName || pair.address) : 'no computer'}{computers.list.length > 1 ? ' ⇄' : ''}</Text>
        <Text style={[s.online, { color: status.color }]}>● {status.text}</Text>
      </Pressable>
      {open && pair ? <Session key={open.key} ask={ask} session={open} haptics={haptics} onBack={() => setOpen(null)}
          onDogEars={(thread, title) => { setEarsOf({ thread, title }); setOpen(null); setTab('dogears'); }}
          onClosed={() => { setOpen(null); void refreshSessions(true); }} />
      : <>
        <View style={s.flex}>
          {tab === 'sessions'
            ? <Home ask={ask} pair={pair} host={host} haptics={haptics} sessions={sessions} loading={loading} error={error}
                providers={providers} providersError={providersError} folders={folders} start={start} onAdd={addOne}
                onRefresh={() => void refreshSessions()} onLoadProviders={() => void loadProviders(true)}
                onOpen={info => { if (haptics) vibrate('tick'); setOpen({ key: info.id, id: info.id, provider: info.provider, title: info.title, folder: info.folder }); }}
                onNew={(provider, folder) => setOpen({ key: 'new-' + Date.now(), provider, folderId: folder?.id, folder: folder?.name })}
                onSettings={() => select('settings')} onArchive={info => void archive(info)} />
            : tab === 'history' && pair
            ? <History ask={ask} host={host}
                onOpen={info => { if (haptics) vibrate('tick'); setOpen({ key: info.id, id: info.id, provider: info.provider, title: info.title, folder: info.folder, archived: true, from: 'history' }); }} />
            : tab === 'dogears' && pair
            ? <DogEars key={earsOf?.thread ?? 'all'} only={earsOf} onAll={() => { if (haptics) vibrate('tick'); setEarsOf(undefined); }} ask={ask} host={host} feedback={kind => { if (haptics) vibrate(kind); }}
                onOpen={d => { if (haptics) vibrate('tick'); setOpen({ key: d.id, id: d.thread, provider: d.provider ?? 'claude', title: d.title, archived: d.archived, from: 'dog ears', find: d.text }); }} />
            : <Settings pair={pair} host={host} computers={computers} onAdd={addOne} onUse={pickOne} onRemove={removeOne} haptics={haptics} setHaptics={setHaptics}
                providers={providers} providersError={providersError} onLoadProviders={fresh => void loadProviders(fresh)} />}
        </View>
        <View style={s.tabs} accessibilityRole="tablist">
          {([['sessions', 'Sessions', anyWorking ? 'sessions ⠿' : 'sessions'], ['history', 'History', 'history'],
            ['dogears', 'Dog ears', 'dog ears'], ['settings', 'Settings', 'settings']] as const)
            .map(([id, label, text]) => <Pressable key={id} accessibilityRole="tab" accessibilityLabel={label}
              accessibilityState={{ selected: tab === id }} onPress={() => select(id)} style={[s.tab, tab === id && s.selected]}>
              <Text style={[s.tabText, tab === id && { color: c.text }]}>{tab === id ? '[ ' + text + ' ]' : text}</Text>
            </Pressable>)}
        </View>
      </>}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  background: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: c.frame },
  page: { flex: 1, width: '100%', maxWidth: 540, backgroundColor: c.bg },
  flex: { flex: 1 },
  status: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 8,
    backgroundColor: c.panel, borderBottomWidth: 1, borderBottomColor: c.line },
  brand: { fontFamily: f.strong, fontSize: 13, color: c.orange },
  host: { flex: 1, fontFamily: f.regular, fontSize: 13, color: c.muted, marginLeft: 8 },
  online: { fontFamily: f.medium, fontSize: 12 },
  tabs: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: c.line, backgroundColor: c.panel },
  tab: { flexGrow: 1, paddingHorizontal: 4, alignItems: 'center', paddingVertical: 13, borderTopWidth: 2, borderTopColor: 'transparent', marginTop: -1 },
  selected: { borderTopColor: c.orange },
  tabText: { fontFamily: f.medium, fontSize: 13, color: c.muted },
});
