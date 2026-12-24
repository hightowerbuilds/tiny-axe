import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Modal, Platform, Pressable, ScrollView,
  StyleSheet, Switch, Text, View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Laptop, ScanLine, Vibrate, X } from 'lucide-react-native';
import { exchange, savePair } from './client';
import { colors as c, fonts as f, vibrate } from './theme';
import { decodePair, type Pair } from './protocol';

type Props = {
  pair: Pair | null;
  onChange: (pair: Pair | null) => void;
  haptics: boolean;
  setHaptics: (enabled: boolean) => void;
  close: () => void;
};

export default function Connection({ pair, onChange, haptics, setHaptics, close }: Props) {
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
      if (permission?.granted || (await request()).granted) {
        setScanning(true);
      } else setError('Camera access is off. Paste the pairing code instead.');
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
      setError(e instanceof Error ? e.message : 'Couldn’t pair with the Mac.');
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

  return (
    <Modal animationType="slide" transparent onRequestClose={close}>
      <View style={s.backdrop}>
        <Pressable disabled={loading} accessibilityLabel="Dismiss" onPress={close} style={StyleSheet.absoluteFill} />
        <View style={s.sheet}>
          <ScrollView contentContainerStyle={s.content}>
            <View style={s.row}>
              <Text style={s.title}>Settings</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Close settings" disabled={loading} hitSlop={10} style={s.close} onPress={close}>
                <X size={21} color={c.ink} />
              </Pressable>
            </View>
            <View style={s.row}>
              <Vibrate color={c.green} size={22} />
              <Text style={s.label}>Haptic feedback</Text>
              <Switch accessibilityLabel="Haptic feedback" trackColor={{ true: c.green }} value={haptics}
                onValueChange={next => { setHaptics(next); if (next) vibrate('press'); }} />
            </View>
            <View style={s.rule} />
            <View style={s.row}>
              <Laptop color={c.green} size={22} />
              <Text style={s.label}>{pair ? 'Your Mac' : 'Pair a Mac'}</Text>
            </View>
            <Text style={s.body}>
              {pair ? 'Paired with ' + pair.address + '. Messages go to Claude through this Mac.'
                : 'Demo replies stay on this device. For live chat, run npm run bridge in Tiny Axe on your Mac. Use the same Wi-Fi or private VPN, then scan or paste the code.'}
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
                {pair && !scanning && <View style={s.row}>
                  <Pressable onPress={() => void connect()} hitSlop={8}><Text style={s.link}>Test connection</Text></Pressable>
                  <Pressable onPress={() => void disconnect()} hitSlop={8}><Text style={[s.link, { color: c.error }]}>Disconnect</Text></Pressable>
                </View>}
                <Text style={s.small}>Changing connections starts a new chat. Your unsent draft stays here.</Text>
              </>}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: '#0E271F66', justifyContent: 'flex-end', alignItems: 'center' },
  sheet: { width: '100%', maxWidth: 520, maxHeight: '91%', borderTopLeftRadius: 32, borderTopRightRadius: 32, backgroundColor: c.paper },
  content: { padding: 25, paddingBottom: 48, gap: 18 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 11 },
  title: { fontFamily: f.title, fontSize: 29, color: c.ink },
  close: { backgroundColor: '#E6E9DF', borderRadius: 30, padding: 9 },
  rule: { height: 1, backgroundColor: c.line },
  label: { fontFamily: f.strong, fontSize: 17, flexShrink: 1, marginRight: 'auto', color: c.ink },
  body: { fontFamily: f.regular, fontSize: 16, color: c.muted, lineHeight: 23 },
  small: { fontFamily: f.regular, fontSize: 13, color: c.muted, lineHeight: 19 },
  camera: { height: 220, borderRadius: 20, overflow: 'hidden' },
  button: { backgroundColor: c.green, minHeight: 52, borderRadius: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  white: { color: 'white', fontFamily: f.strong, fontSize: 16 },
  link: { fontFamily: f.strong, textAlign: 'center', fontSize: 15, color: c.green, padding: 4 },
});
