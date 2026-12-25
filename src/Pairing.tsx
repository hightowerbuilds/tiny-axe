// Signs this phone in to a computer running the Tiny Axe bridge. Scanning or pasting its code
// once is enough: the computer keeps the same code across restarts.
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { exchange } from './client';
import { colors as c, fonts as f, vibrate } from './theme';
import { decodePair } from './protocol';
import { Button, Code } from './Term';

type Props = {
  onAdd: (code: string, name: string) => Promise<void>;
  haptics: boolean;
  first?: boolean;
};

export default function Pairing({ onAdd, haptics, first }: Props) {
  const [permission, request] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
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
  async function connect(value: string) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setLoading(true);
    setScanning(false);
    setError('');
    try {
      const reply = await exchange(decodePair(value), { kind: 'ping' }, controller);
      if (controller.signal.aborted || reply.kind !== 'ready') return;
      await onAdd(value.trim(), reply.host);
      if (haptics) vibrate('sent');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t sign in to that computer.');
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

  return (
    <View style={s.box}>
      {first ? <>
        <Text style={s.body}>Agents run on your own computer (macOS or Linux) with your own subscriptions. In the Tiny Axe folder there, run:</Text>
        <Code>npm run bridge</Code>
        <Text style={s.body}>Stay on the same Wi-Fi or private VPN, then {camera ? 'scan the QR code or paste' : 'paste'} the code it prints. You only do this once per computer.</Text>
      </> : <Text style={s.body}>
        On the other computer, run <Text style={s.strong}>npm run bridge</Text> (add <Text style={s.strong}>-- --show-code</Text> if it was set up before), then {camera ? 'scan or paste' : 'paste'} its code.
      </Text>}
      {error ? <Text accessibilityLiveRegion="polite" style={[s.body, { color: c.red }]}>▲ {error}</Text> : null}
      {scanning && <View style={s.camera}>
        <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={({ data }) => void connect(data)} onMountError={() => {
            setScanning(false); setError('Camera unavailable. Paste the code instead.');
          }} />
      </View>}
      {loading ? <ActivityIndicator color={c.orange} style={{ minHeight: 44 }} /> : <View style={s.actions}>
        {camera && <Button tone={first ? 'accent' : 'plain'} label={scanning ? 'stop scanning' : 'scan code'}
          onPress={() => scanning ? setScanning(false) : void scan()} style={s.flex} />}
        <Button tone={first && !camera ? 'accent' : 'plain'} label="paste code" accessibilityLabel="Paste pairing code"
          onPress={() => void pasteCode()} style={s.flex} />
      </View>}
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  box: { gap: 12 },
  body: { fontFamily: f.regular, fontSize: 13, lineHeight: 20, color: c.soft },
  strong: { fontFamily: f.strong, color: c.text },
  actions: { flexDirection: 'row', gap: 10 },
  camera: { height: 220, borderRadius: 8, overflow: 'hidden', borderWidth: 1, borderColor: c.line },
});
