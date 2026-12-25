import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { exchange, savePair } from './client';
import { colors as c, fonts as f, vibrate } from './theme';
import { decodePair, type Pair } from './protocol';
import { Button, Code } from './Term';

type Props = { pair: Pair | null; onChange: (pair: Pair | null) => void; haptics: boolean };

export default function Pairing({ pair, onChange, haptics }: Props) {
  const [permission, request] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const camera = Platform.OS === 'ios';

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
      } else setStatus('connected to ' + reply.host);
      if (haptics) vibrate('sent');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t pair with the builder.');
      if (haptics) vibrate('error');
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
      else setError('Copy your pairing code first, then tap paste code.');
    } catch { setError('Couldn’t paste the code. Allow paste access or scan the QR code.'); }
  }
  async function disconnect() {
    try { await savePair(null); onChange(null); }
    catch { setError('Couldn’t remove the pairing from Keychain.'); }
  }

  return (
    <View style={s.box}>
      {pair ? <Text style={s.body}>
          paired with <Text style={s.strong}>{pair.address}</Text>. agents run on that machine.
        </Text>
        : <>
          <Text style={s.body}>Agents run on your computer with your own subscriptions. In the Tiny Axe folder there, run:</Text>
          <Code>npm run bridge</Code>
          <Text style={s.body}>Stay on the same Wi-Fi or private VPN, then {camera ? 'scan the QR code or paste' : 'paste'} the pairing code.</Text>
        </>}
      {status ? <Text style={[s.body, { color: c.green }]}>● {status}</Text> : null}
      {error ? <Text accessibilityLiveRegion="polite" style={[s.body, { color: c.red }]}>▲ {error}</Text> : null}
      {scanning && <View style={s.camera}>
        <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={({ data }) => void connect(data)} onMountError={() => {
            setScanning(false); setError('Camera unavailable. Paste the code instead.');
          }} />
      </View>}
      {loading ? <ActivityIndicator color={c.orange} style={{ minHeight: 44 }} /> : <View style={s.actions}>
        {camera && <Button tone={pair ? 'plain' : 'accent'} label={scanning ? 'stop scanning' : 'scan code'}
          onPress={() => scanning ? setScanning(false) : void scan()} style={s.flex} />}
        <Button tone={pair || camera ? 'plain' : 'accent'} label="paste code" accessibilityLabel="Paste pairing code"
          onPress={() => void pasteCode()} style={s.flex} />
      </View>}
      {pair && !scanning && !loading && <View style={s.actions}>
        <Button label="test" accessibilityLabel="Test connection" onPress={() => void connect()} style={s.flex} />
        <Button tone="danger" label="disconnect" onPress={() => void disconnect()} style={s.flex} />
      </View>}
      {pair && <Text style={s.small}>Changing builders clears the session list on this phone.</Text>}
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  box: { gap: 12 },
  body: { fontFamily: f.regular, fontSize: 13, lineHeight: 20, color: c.soft },
  strong: { fontFamily: f.strong, color: c.text },
  small: { fontFamily: f.regular, fontSize: 12, lineHeight: 18, color: c.muted },
  actions: { flexDirection: 'row', gap: 10 },
  camera: { height: 220, borderRadius: 8, overflow: 'hidden', borderWidth: 1, borderColor: c.line },
});
