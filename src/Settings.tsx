import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Bot, ChevronRight, Laptop, ScanLine, Vibrate, X } from 'lucide-react-native';
import { exchange, savePair } from './client';
import { colors as c, fonts as f, vibrate } from './theme';
import { PROVIDERS, decodePair, type Pair, type ProviderId, type ProviderStatus } from './protocol';
import { CONNECT, providerColor, providerName } from './sessions';

type Props = {
  pair: Pair | null;
  host: string;
  onChange: (pair: Pair | null) => void;
  haptics: boolean;
  setHaptics: (enabled: boolean) => void;
  providers: ProviderStatus[] | null;
  providersError: string;
  onLoadProviders: (fresh?: boolean) => void;
};

export default function Settings(props: Props) {
  const { pair, host, haptics, setHaptics, providers, providersError } = props;
  const [connect, setConnect] = useState<ProviderId | null>(null);
  useEffect(() => { if (pair) props.onLoadProviders(); }, [pair]);
  return (
    <View style={s.flex}>
      <ScrollView contentContainerStyle={s.content}>
        <Text style={s.title}>Settings</Text>
        <Builder {...props} />
        <View style={s.rule} />
        <View style={s.row}>
          <Bot color={c.green} size={22} />
          <Text style={s.label}>Agents</Text>
          {pair && <Pressable onPress={() => props.onLoadProviders(true)} hitSlop={8}><Text style={s.link}>Check again</Text></Pressable>}
        </View>
        <Text style={s.body}>
          {pair ? 'Agents run on ' + (host || 'your builder') + ' with your own subscriptions. Sign in to each one there. Tiny Axe never sees your passwords or tokens.'
            : 'Pair a builder to see its agents. Claude, Codex and Gemini run there on your own subscriptions.'}
        </Text>
        {pair && !providers && !providersError && <ActivityIndicator color={c.green} />}
        {!!providersError && <Text style={[s.body, { color: c.error }]}>{providersError}</Text>}
        {pair && providers && PROVIDERS.map(({ id, name }) => {
          const info = providers.find(p => p.id === id);
          const tone = info?.signedIn ? c.green : info?.installed ? c.orange : c.mutedLight;
          return <Pressable key={id} accessibilityRole="button" accessibilityLabel={name + ', ' + (info?.detail ?? 'Unknown')}
            onPress={() => setConnect(id)} style={({ pressed }) => [s.agent, pressed && { opacity: 0.8 }]}>
            <View style={[s.mark, { backgroundColor: providerColor[id] }]}><Text style={s.markText}>{name[0]}</Text></View>
            <View style={s.flex}>
              <Text style={s.agentName}>{name}</Text>
              <View style={s.status}><View style={[s.dot, { backgroundColor: tone }]} /><Text style={s.meta}>{info?.detail ?? 'Unknown'}</Text></View>
            </View>
            <ChevronRight size={20} color={c.muted} />
          </Pressable>;
        })}
        <View style={s.rule} />
        <View style={s.row}>
          <Vibrate color={c.green} size={22} />
          <Text style={s.label}>Haptic feedback</Text>
          <Switch accessibilityLabel="Haptic feedback" trackColor={{ true: c.green }} value={haptics}
            onValueChange={next => { setHaptics(next); if (next) vibrate('press'); }} />
        </View>
      </ScrollView>
      {connect && <ConnectSheet id={connect} host={host} info={providers?.find(p => p.id === connect)}
        close={() => setConnect(null)} recheck={() => props.onLoadProviders(true)} />}
    </View>
  );
}

function Builder({ pair, onChange, haptics }: Props) {
  const [permission, request] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  async function scan() {
    setError('');
    try {
      if (permission?.granted || (await request()).granted) setScanning(true);
      else setError('Camera access is off. Paste the pairing code instead.');
    } catch { setError('Couldn’t open the camera. Paste the pairing code instead.'); }
  }
  async function connect(value?: string) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setLoading(true);
    setScanning(false);
    setStatus('');
    setError('');
    try {
      const connection = value === undefined ? pair : decodePair(value);
      if (!connection) return;
      const reply = await exchange(connection, { kind: 'ping' }, controller);
      if (controller.signal.aborted || reply.kind !== 'ready') return;
      if (value !== undefined) {
        await savePair(value.trim());
        onChange(connection);
      } else setStatus('Connected to ' + reply.host);
      if (haptics) vibrate('sent');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t pair with the builder.');
    } finally {
      active.current = null;
      setLoading(false);
    }
  }
  async function pasteCode() {
    setScanning(false);
    try {
      const code = await Clipboard.getStringAsync();
      if (code.trim()) await connect(code);
      else setError('Copy your pairing code first, then tap Paste code.');
    } catch { setError('Couldn’t paste the code. Allow paste access or scan the QR code.'); }
  }
  async function disconnect() {
    try { await savePair(null); onChange(null); }
    catch { setError('Couldn’t remove the pairing from Keychain.'); }
  }

  return <>
    <View style={s.row}>
      <Laptop color={c.green} size={22} />
      <Text style={s.label}>{pair ? 'Your builder' : 'Pair a builder'}</Text>
    </View>
    <Text style={s.body}>
      {pair ? 'Paired with ' + pair.address + '. Sessions run on this machine.'
        : 'Demo replies stay on this device. For live sessions, run npm run bridge in Tiny Axe on your Mac. Use the same Wi-Fi or private VPN, then scan or paste the code.'}
    </Text>
    {status ? <Text style={s.label}>{status}</Text> : null}
    {error ? <Text style={[s.body, { color: c.error }]}>{error}</Text> : null}
    {Platform.OS !== 'ios' ? <Text style={s.body}>Pairing and physical haptics are available on iPhone.</Text>
      : loading ? <ActivityIndicator color={c.green} /> : <>
        {scanning && <View style={s.camera}>
          <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => void connect(data)} onMountError={() => {
              setScanning(false); setError('Camera unavailable. Paste the code instead.');
            }} />
        </View>}
        <Pressable style={s.button} onPress={() => scanning ? setScanning(false) : void scan()}>
          <ScanLine color="white" size={19} /><Text style={s.white}>{scanning ? 'Stop scanning' : 'Scan pairing code'}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={pasteCode} hitSlop={8}>
          <Text style={s.link}>Paste code instead</Text>
        </Pressable>
        {pair && !scanning && <View style={s.actions}>
          <Pressable onPress={() => void connect()} hitSlop={8}><Text style={s.link}>Test connection</Text></Pressable>
          <Pressable onPress={() => void disconnect()} hitSlop={8}><Text style={[s.link, { color: c.error }]}>Disconnect</Text></Pressable>
        </View>}
        <Text style={s.small}>Changing builders clears the session list on this phone.</Text>
      </>}
  </>;
}

function ConnectSheet({ id, host, info, close, recheck }:
  { id: ProviderId; host: string; info?: ProviderStatus; close: () => void; recheck: () => void }) {
  const [copied, setCopied] = useState('');
  const steps = CONNECT[id];
  const command = !info?.installed ? steps.install : steps.signIn;
  async function copy() {
    try { await Clipboard.setStringAsync(command); setCopied(command); } catch { setCopied(''); }
  }
  return (
    <Modal animationType="slide" transparent onRequestClose={close}>
      <View style={s.backdrop}>
        <Pressable accessibilityLabel="Dismiss" onPress={close} style={StyleSheet.absoluteFill} />
        <View style={s.sheet}>
          <View style={s.row}>
            <Text style={s.sheetTitle}>{providerName(id)}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={10} style={s.close} onPress={close}>
              <X size={21} color={c.ink} />
            </Pressable>
          </View>
          <Text style={s.label}>{info?.detail ?? 'Unknown'}</Text>
          {info?.signedIn ? <Text style={s.body}>
              {providerName(id)} is ready on {host || 'your builder'}. To switch accounts, run this there:
            </Text>
            : <Text style={s.body}>
              {info?.installed ? 'On ' + (host || 'your builder') + ', open a terminal and run:'
                : providerName(id) + ' isn’t installed on ' + (host || 'your builder') + '. Install it there with:'}
            </Text>}
          <Text selectable style={s.code}>{info?.signedIn ? steps.signIn : command}</Text>
          {!info?.signedIn && info?.installed && steps.signInNote && <Text style={s.body}>{steps.signInNote}</Text>}
          {!info?.installed && <Text style={s.body}>Then run {steps.signIn} to sign in.</Text>}
          <View style={s.actions}>
            <Pressable onPress={() => void copy()} hitSlop={8}>
              <Text style={s.link}>{copied ? 'Copied' : 'Copy command'}</Text>
            </Pressable>
            <Pressable onPress={recheck} hitSlop={8}><Text style={s.link}>Check again</Text></Pressable>
          </View>
          <Text style={s.small}>Sign-in happens in {providerName(id)}’s own app on your builder, so your subscription stays with the official client.</Text>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 23, paddingBottom: 40, gap: 16 },
  title: { fontFamily: f.title, fontSize: 33, color: c.ink, letterSpacing: -1.2, marginTop: 8 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 11 },
  actions: { flexDirection: 'row', justifyContent: 'space-around', gap: 11 },
  rule: { height: 1, backgroundColor: c.line, marginVertical: 4 },
  label: { fontFamily: f.strong, fontSize: 17, flexShrink: 1, marginRight: 'auto', color: c.ink },
  body: { fontFamily: f.regular, fontSize: 16, color: c.muted, lineHeight: 23 },
  small: { fontFamily: f.regular, fontSize: 13, color: c.muted, lineHeight: 19 },
  camera: { height: 220, borderRadius: 20, overflow: 'hidden' },
  button: { backgroundColor: c.green, minHeight: 52, borderRadius: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  white: { color: 'white', fontFamily: f.strong, fontSize: 16 },
  link: { fontFamily: f.strong, textAlign: 'center', fontSize: 15, color: c.green, padding: 4 },
  agent: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: c.white, borderWidth: 1, borderColor: c.line,
    borderRadius: 18, padding: 13 },
  mark: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  markText: { color: 'white', fontFamily: f.strong, fontSize: 17 },
  agentName: { fontFamily: f.strong, fontSize: 16, color: c.ink },
  status: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 4 },
  dot: { width: 8, height: 8, borderRadius: 8 },
  meta: { fontFamily: f.regular, fontSize: 13, color: c.muted },
  backdrop: { flex: 1, backgroundColor: '#0E271F66', justifyContent: 'flex-end', alignItems: 'center' },
  sheet: { width: '100%', maxWidth: 520, borderTopLeftRadius: 32, borderTopRightRadius: 32, backgroundColor: c.paper,
    padding: 25, paddingBottom: 44, gap: 14 },
  sheetTitle: { fontFamily: f.title, fontSize: 29, color: c.ink },
  close: { backgroundColor: '#E6E9DF', borderRadius: 30, padding: 9 },
  code: { fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }), fontSize: 15, color: c.ink,
    backgroundColor: '#E9ECE2', borderRadius: 12, padding: 14 },
});
