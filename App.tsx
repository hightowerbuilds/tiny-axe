import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import { JetBrainsMono_400Regular } from '@expo-google-fonts/jetbrains-mono/400Regular';
import { JetBrainsMono_500Medium } from '@expo-google-fonts/jetbrains-mono/500Medium';
import { JetBrainsMono_700Bold } from '@expo-google-fonts/jetbrains-mono/700Bold';
import AsciiAxe from './src/AsciiAxe';
import Home from './src/Home';
import Session from './src/Session';
import History from './src/History';
import DogEars from './src/DogEars';
import Settings from './src/Settings';
import { colors as c, fonts as f, vibrate } from './src/theme';
import { addComputer, ask as askComputer, learn, loadComputers, moveComputer, removeComputer, saveComputers, type Computers } from './src/client';
import { isAway } from './src/route';
import { decodePair } from './src/protocol';
import type { Folder, Pair, ProviderStatus, Request, SessionInfo } from './src/protocol';
import type { OpenSession } from './src/sessions';

type Tab = 'sessions' | 'history' | 'dogears' | 'settings';
// While an agent works, the list checks back this often to catch it finishing.
const RETRY_MS = 8000;
const LIST_POLL_MS = 3500;
// From this width on, as on an iPad, the lists and the chat sit side by side.
const WIDE = 700;

export default function App() {
  const [loaded, error] = useFonts({
    JetBrainsMono: JetBrainsMono_400Regular, JetBrainsMonoMedium: JetBrainsMono_500Medium,
    JetBrainsMonoBold: JetBrainsMono_700Bold,
  });
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <View style={s.background}>
        {loaded || error ? <Shell /> : <ActivityIndicator color={c.accent} />}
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
  const [away, setAway] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [providers, setProviders] = useState<ProviderStatus[] | null>(null);
  const [providersError, setProvidersError] = useState('');
  // Project folders on the active computer. null when its bridge is too old to have them.
  const [folders, setFolders] = useState<Folder[] | null>(null);
  const [foldersError, setFoldersError] = useState('');
  const [start, setStart] = useState<{ name: string; path: string } | undefined>();
  const current = useRef(pair);
  current.current = pair;
  const saved = useRef(computers);
  const inflight = useRef(new Set<AbortController>());
  // The last word sent about having seen a session, so the list doesn't show it as new again.
  const seeing = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    let alive = true;
    loadComputers().then(list => { if (alive) { saved.current = list; setComputers(list); } })
      .catch(() => setError('Couldn’t restore your computers. Sign in to them again in Settings.'))
      .finally(() => { if (alive) setReady(true); });
    return () => {
      alive = false;
      inflight.current.forEach(controller => controller.abort());
    };
  }, []);

  // Each request belongs to the pairing it started with. Answers for an older pairing are dropped.
  function ask(body: Request) {
    const answer = send(body);
    if (body.kind === 'seen') seeing.current = answer.catch(() => undefined);
    return answer;
  }
  async function send(body: Request) {
    const target = current.current;
    if (!target) throw new Error('Sign in to a computer first.');
    const controller = new AbortController();
    inflight.current.add(controller);
    try {
      const reply = await askComputer(saved.current, target, body, controller,
        address => store(moveComputer(saved.current, target.key, address)));
      // The key is the computer: its address may have changed on the way.
      return current.current?.key === target.key ? reply : null;
    } finally {
      inflight.current.delete(controller);
    }
  }

  async function refreshSessions(quiet = false) {
    if (!current.current) return;
    if (!quiet) { setLoading(true); setError(''); }
    try {
      await Promise.race([seeing.current, new Promise(resolve => setTimeout(resolve, 1000))]);
      const reply = await ask({ kind: 'sessions' });
      if (reply?.kind !== 'sessions') return;
      setSessions(reply.sessions);
      setHost(reply.host);
      // The computer's own names keep the saved list up to date.
      const next = current.current && learn(saved.current, current.current.key, reply.host, reply.local, reply.relay);
      if (next && next !== saved.current) void store(next);
      setOnline(true);
      setAway(!!current.current && isAway(current.current.key));
      setError('');
    } catch (err) {
      setOnline(false);
      setError(message(err, 'Couldn’t load sessions from your computer.'));
    } finally {
      if (!quiet) setLoading(false);
    }
  }
  const wide = useWindowDimensions().width >= WIDE;
  const home = ready && !!pair && tab === 'sessions' && (wide || !open);
  useEffect(() => { if (home) void refreshSessions(); }, [home, pair]);
  const anyWorking = sessions.some(x => x.state === 'working');
  // Beside an open chat the list keeps up with it, too.
  const following = anyWorking || (wide && !!open);
  useEffect(() => {
    if (!home || !following) return;
    const timer = setInterval(() => void refreshSessions(true), LIST_POLL_MS);
    return () => clearInterval(timer);
  }, [home, following]);
  // Offline, it keeps trying: the computer may be waking up or changing address.
  useEffect(() => {
    if (!home || online !== false) return;
    const timer = setInterval(() => void refreshSessions(true), RETRY_MS);
    return () => clearInterval(timer);
  }, [home, online]);

  // A bridge that doesn't know about folders is one thing; one that couldn't say right now is
  // another, and must never look like it: an agent started without its folder has no files.
  async function loadFolders() {
    const target = current.current;
    setFoldersError('');
    try {
      const reply = await ask({ kind: 'folders' });
      if (reply?.kind !== 'folders') return;
      setFolders(reply.folders);
      setStart(reply.start);
    } catch (err) {
      const about = await ask({ kind: 'ping' }).catch(() => null);
      if (current.current?.key !== target?.key) return;
      setStart(undefined);
      if (about?.kind === 'ready' && !about.features?.includes('folders')) { setFolders(null); return; }
      setFolders([]);
      setFoldersError(message(err, 'Couldn’t load the folders on your computer.'));
    }
  }

  async function loadProviders(fresh = false) {
    if (!current.current || (providers && !fresh)) return;
    setProvidersError('');
    if (fresh) setProviders(null);
    try {
      // Both before the agents show, so picking one always knows whether to ask for a folder.
      const [reply] = await Promise.all([ask({ kind: 'providers' }), loadFolders()]);
      if (reply?.kind === 'providers') setProviders(reply.providers);
    } catch (err) {
      setProvidersError(message(err, 'Couldn’t check the agents on your computer.'));
    }
  }

  async function store(next: Computers) {
    saved.current = next;
    setComputers(next);
    await saveComputers(next);
  }
  async function addOne(code: string, name: string) {
    await store(addComputer(saved.current, code, name));
    reset();
  }
  async function removeOne(code: string) {
    await store(removeComputer(saved.current, code));
    if (code === computers.active) reset();
  }
  function pickOne(code: string) {
    if (code === computers.active) return;
    void store({ ...saved.current, active: code });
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
    setFoldersError('');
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

  if (!ready) return <AsciiAxe />;
  const activeName = host || computers.list.find(x => x.code === computers.active)?.name;
  const status = !pair ? { color: c.faint, text: 'signed out' }
    : online === false ? { color: c.red, text: 'offline' }
    : online ? { color: c.green, text: away ? 'online · away' : 'online' } : { color: c.amber, text: 'connecting' };
  // The lists: the whole screen on a phone, the left side on an iPad.
  const lists = <View style={wide ? s.side : s.flex}>
    <View style={s.flex}>
      {tab === 'sessions'
        ? <Home ask={ask} pair={pair} host={host} haptics={haptics} sessions={sessions} loading={loading} error={error} current={open?.id}
            providers={providers} providersError={providersError} folders={folders} start={start} onAdd={addOne}
            foldersError={foldersError} onLoadFolders={loadFolders}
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
          <Text numberOfLines={1} style={[s.tabText, tab === id && { color: c.text }]}>{tab === id && !wide ? '[ ' + text + ' ]' : text}</Text>
        </Pressable>)}
    </View>
  </View>;
  return (
    <SafeAreaView style={[s.page, wide && { maxWidth: '100%' }]} edges={['top', 'bottom', 'left', 'right']}>
      <Pressable style={s.status} accessibilityRole="button" disabled={!!open && !wide}
        accessibilityLabel={'Tiny Axe on ' + (pair ? host || 'your computer' : 'no computer') + ', ' + status.text + '. Switch computers'}
        onPress={() => select('settings')}>
        <Text style={s.brand}>Tiny Axe</Text>
        <Text numberOfLines={1} style={s.host}>▸ {pair ? (activeName || pair.address) : 'no computer'}{computers.list.length > 1 ? ' ⇄' : ''}</Text>
        <Text style={[s.online, { color: status.color }]}>● {status.text}</Text>
      </Pressable>
      {/* Both places stay put as the window changes size, so an open chat and its draft survive that. */}
      <View style={s.panes}>
        {wide || !open || !pair ? lists : null}
        {open && pair ? <View style={s.flex}>
          <Session key={open.key} ask={ask} session={open} haptics={haptics} roomy={wide} onBack={() => { setOpen(null); if (wide) void refreshSessions(true); }}
            onDogEars={(thread, title) => { setEarsOf({ thread, title }); if (!wide) setOpen(null); setTab('dogears'); }}
            onClosed={() => { setOpen(null); void refreshSessions(true); }} />
        </View>
        : wide ? <View style={s.nothing}>
          <AsciiAxe />
          <Text style={s.hint}>{pair ? 'Choose a session, or start a new one.' : 'Sign in to a computer to start.'}</Text>
        </View> : null}
      </View>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  background: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: c.frame },
  page: { flex: 1, width: '100%', maxWidth: 540, backgroundColor: c.bg },
  flex: { flex: 1 },
  panes: { flex: 1, flexDirection: 'row' },
  side: { width: 340, borderRightWidth: 1, borderRightColor: c.line },
  nothing: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18 },
  hint: { fontFamily: f.regular, fontSize: 13, color: c.muted },
  status: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 8,
    backgroundColor: c.panel, borderBottomWidth: 1, borderBottomColor: c.line },
  brand: { fontFamily: f.strong, fontSize: 13, color: c.accent },
  host: { flex: 1, fontFamily: f.regular, fontSize: 13, color: c.muted, marginLeft: 8 },
  online: { fontFamily: f.medium, fontSize: 12 },
  tabs: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: c.line, backgroundColor: c.panel },
  tab: { flexGrow: 1, paddingHorizontal: 4, alignItems: 'center', paddingVertical: 13, borderTopWidth: 2, borderTopColor: 'transparent', marginTop: -1 },
  selected: { borderTopColor: c.accent },
  tabText: { fontFamily: f.medium, fontSize: 13, color: c.muted },
});
