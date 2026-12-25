import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { colors as c, fonts as f, vibrate } from './theme';
import { PROVIDERS, type Pair, type ProviderId, type ProviderStatus } from './protocol';
import type { Computers } from './client';
import { CONNECT, providerColor, providerName } from './sessions';
import Pairing from './Pairing';
import { Button, Code, Rule } from './Term';

type Props = {
  pair: Pair | null;
  host: string;
  computers: Computers;
  onAdd: (code: string, name: string) => Promise<void>;
  onUse: (code: string) => void;
  onRemove: (code: string) => Promise<void>;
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
        <Text accessibilityRole="header" style={s.title}>settings</Text>
        <Rule label="computers" />
        {props.computers.list.map(computer => {
          const using = computer.code === props.computers.active;
          const address = computer.code.split(':').slice(2, 4).join(':');
          return <View key={computer.code} style={[s.agent, using && { borderColor: c.orange }]}>
            <Text style={[s.dot, { color: using ? c.green : c.faint }]}>{using ? '●' : '○'}</Text>
            <View style={s.flex}>
              <Text style={s.name}>{computer.name}</Text>
              <Text style={s.meta}>{using ? 'in use · ' : ''}{address}</Text>
            </View>
            {!using && <Button label="use" accessibilityLabel={'Use ' + computer.name} onPress={() => props.onUse(computer.code)} />}
            <Button tone="danger" label="✕" accessibilityLabel={'Remove ' + computer.name} onPress={() => void props.onRemove(computer.code)} />
          </View>;
        })}
        <Rule label={props.computers.list.length ? 'add a computer' : 'sign in to a computer'} />
        <Pairing onAdd={props.onAdd} haptics={haptics} first={!props.computers.list.length} />

        <Rule label="agents" right={pair && <Pressable accessibilityRole="button" accessibilityLabel="Check agents again"
          onPress={() => props.onLoadProviders(true)} hitSlop={8}><Text style={s.link}>↻ check</Text></Pressable>} />
        <Text style={s.body}>
          {pair ? 'Agents run on ' + (host || 'this computer') + ' with your own subscriptions. Sign in to each one there. Tiny Axe never sees your passwords or tokens.'
            : 'Sign in to a computer to see its agents. Claude, Codex and Gemini run there on your own subscriptions.'}
        </Text>
        {pair && !providers && !providersError && <ActivityIndicator color={c.orange} />}
        {!!providersError && <Text style={[s.body, { color: c.red }]}>▲ {providersError}</Text>}
        {pair && providers && PROVIDERS.map(({ id, name }) => {
          const info = providers.find(p => p.id === id);
          const tone = info?.signedIn ? c.green : info?.installed ? c.amber : c.faint;
          return <Pressable key={id} accessibilityRole="button" accessibilityLabel={name + ', ' + (info?.detail ?? 'Unknown')}
            onPress={() => setConnect(id)} style={({ pressed }) => [s.agent, pressed && { backgroundColor: c.raised }]}>
            <Text style={[s.dot, { color: providerColor[id] }]}>●</Text>
            <View style={s.flex}>
              <Text style={s.name}>{name.toLowerCase()}</Text>
              <Text style={[s.meta, { color: tone }]}>{info?.detail ?? 'Unknown'}</Text>
            </View>
            <Text style={s.meta}>›</Text>
          </Pressable>;
        })}

        <Rule label="feedback" />
        <View style={s.row}>
          <Text style={[s.name, s.flex]}>haptics</Text>
          <Switch accessibilityLabel="Haptic feedback" value={haptics}
            trackColor={{ true: c.orange, false: c.line }} thumbColor={c.text} ios_backgroundColor={c.line}
            onValueChange={next => { setHaptics(next); if (next) vibrate('press'); }} />
        </View>
      </ScrollView>
      {connect && <ConnectSheet id={connect} host={host} info={providers?.find(p => p.id === connect)}
        close={() => setConnect(null)} recheck={() => props.onLoadProviders(true)} />}
    </View>
  );
}

function ConnectSheet({ id, host, info, close, recheck }:
  { id: ProviderId; host: string; info?: ProviderStatus; close: () => void; recheck: () => void }) {
  const [copied, setCopied] = useState(false);
  const steps = CONNECT[id];
  const command = info?.installed ? steps.signIn : steps.install;
  const where = host || 'this computer';
  async function copy() {
    try { await Clipboard.setStringAsync(command); setCopied(true); } catch { setCopied(false); }
  }
  return (
    <Modal animationType="slide" transparent onRequestClose={close}>
      <View style={s.backdrop}>
        <Pressable accessibilityLabel="Dismiss" onPress={close} style={StyleSheet.absoluteFill} />
        <View style={s.sheet}>
          <View style={s.row}>
            <Text accessibilityRole="header" style={[s.title, s.flex]}>
              <Text style={{ color: providerColor[id] }}>● </Text>{providerName(id).toLowerCase()}
            </Text>
            <Button label="esc" accessibilityLabel="Close" onPress={close} />
          </View>
          <Text style={[s.name, { color: info?.signedIn ? c.green : c.amber }]}>{info?.detail ?? 'Unknown'}</Text>
          <Text style={s.body}>
            {info?.signedIn ? providerName(id) + ' is ready on ' + where + '. To switch accounts, run this there:'
              : info?.installed ? 'On ' + where + ', open a terminal and run:'
              : providerName(id) + ' isn’t installed on ' + where + '. Install it there with:'}
          </Text>
          <Code>{command}</Code>
          {!info?.signedIn && info?.installed && steps.signInNote && <Text style={s.body}>{steps.signInNote}</Text>}
          {!info?.installed && <Text style={s.body}>Then run {steps.signIn} to sign in.</Text>}
          <View style={s.row}>
            <Button label={copied ? 'copied ✓' : 'copy command'} onPress={() => void copy()} style={s.flex} />
            <Button label="check again" onPress={recheck} style={s.flex} />
          </View>
          <Text style={s.small}>Sign-in happens in {providerName(id)}’s own app on {where}, so your subscription stays with the official client.</Text>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 18, paddingBottom: 40, gap: 14 },
  title: { fontFamily: f.strong, fontSize: 17, color: c.text },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  body: { fontFamily: f.regular, fontSize: 13, color: c.soft, lineHeight: 20 },
  small: { fontFamily: f.regular, fontSize: 12, color: c.muted, lineHeight: 18 },
  link: { fontFamily: f.medium, fontSize: 12, color: c.orange, paddingHorizontal: 4 },
  agent: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderColor: c.line, borderRadius: 8, padding: 12 },
  dot: { fontSize: 14, fontFamily: f.strong },
  name: { fontFamily: f.medium, fontSize: 14, color: c.text },
  meta: { fontFamily: f.regular, fontSize: 12, color: c.muted, marginTop: 2 },
  backdrop: { flex: 1, backgroundColor: '#000000AA', justifyContent: 'flex-end', alignItems: 'center' },
  sheet: { width: '100%', maxWidth: 540, borderTopLeftRadius: 14, borderTopRightRadius: 14, backgroundColor: c.panel,
    borderWidth: 1, borderColor: c.line, padding: 20, paddingBottom: 40, gap: 12 },
});
