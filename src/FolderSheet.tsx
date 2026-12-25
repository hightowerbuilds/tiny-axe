import React, { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { confirmOwner } from './owner';
import type { Folder, FoundFolder, ProviderId } from './protocol';
import { providerName, type Ask } from './sessions';
import { Button, KeyButton } from './Term';
import { colors as c, fonts as f } from './theme';

type Props = {
  ask: Ask;
  agent: ProviderId;
  host: string;
  folders: Folder[];
  // Where Tiny Axe was opened on the computer: the first choice.
  start?: { name: string; path: string };
  // Why the folders used before aren't here, and how to ask for them again.
  problem: string;
  retry: () => Promise<void>;
  close: () => void;
  back: () => void;
  pick: (folder?: Folder) => void;
};
type Place = { path: string; up?: string; folders: FoundFolder[] };

// Where a new session works: a folder used before, any other in the computer's home folder, or
// none. Full access is the usual choice; turning it on for a folder takes Face ID.
export default function FolderSheet({ ask, agent, host, folders, start, problem, retry, close, back, pick }: Props) {
  const name = providerName(agent);
  const [full, setFull] = useState(true);
  // The folder being looked in, once browsing.
  const [place, setPlace] = useState<Place | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function look(path?: string) {
    setBusy(true);
    setError('');
    try {
      const reply = await ask({ kind: 'browse', path });
      if (reply?.kind === 'browse') setPlace(reply);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t look in that folder.');
    } finally {
      setBusy(false);
    }
  }

  async function work(path: string, known?: Folder) {
    if (busy) return;
    if (known && (known.ask === false) === full) { pick(known); return; }
    setBusy(true);
    setError('');
    try {
      if (full && !await confirmOwner(`Give agents full access to ${path}`.slice(0, 120))) {
        setError('Face ID didn’t confirm it’s you, so nothing changed.');
        return;
      }
      const reply = await ask({ kind: 'open-folder', path, ask: !full });
      if (reply?.kind === 'folder') pick(reply.folder);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t open that folder.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal animationType="slide" transparent onRequestClose={close}>
      <View style={s.backdrop}>
        <Pressable accessibilityLabel="Dismiss" onPress={close} style={StyleSheet.absoluteFill} />
        <View style={s.sheet}>
          <View style={s.head}>
            <Text accessibilityRole="header" style={[s.title, s.flex]}>where should {name.toLowerCase()} work?</Text>
            <Button label="‹ back" accessibilityLabel={place ? 'Back to folders' : 'Back to agents'}
              onPress={() => { setError(''); if (place) setPlace(null); else back(); }} />
          </View>
          <View style={s.modes} accessibilityRole="radiogroup">
            {([[true, 'full access'], [false, 'ask first']] as const).map(([value, label]) =>
              <Pressable key={label} accessibilityRole="radio" accessibilityLabel={label} aria-checked={full === value}
                onPress={() => setFull(value)} style={[s.mode, full === value && s.modeOn]}>
                <Text style={[s.modeText, full === value && { color: c.accent }]}>{full === value ? '● ' : '○ '}{label}</Text>
              </Pressable>)}
          </View>
          <Text style={s.body}>{full
            ? `${name} edits files, runs any command and uses the network without asking.`
            : `${name} reads on its own. Each edit and command waits for your OK.`}</Text>
          {!!error && <Text accessibilityLiveRegion="polite" style={[s.body, { color: c.red }]}>▲ {error}</Text>}
          {place ? <>
            <View style={s.head}>
              <Text numberOfLines={1} ellipsizeMode="head" style={[s.path, s.flex]}>{place.path}</Text>
              {busy && <ActivityIndicator color={c.accent} />}
              {!!place.up && <Button label="↑ up" accessibilityLabel="Up one folder" disabled={busy} onPress={() => void look(place.up)} />}
            </View>
            <ScrollView key={place.path} style={s.list}>
              {!place.folders.length && <Text style={[s.body, s.found]}>No folders in here.</Text>}
              {place.folders.map(x => <Pressable key={x.path} accessibilityRole="button" accessibilityLabel={'Look in ' + x.name}
                disabled={busy} onPress={() => void look(x.path)} style={({ pressed }) => [s.found, pressed && { backgroundColor: c.raised }]}>
                <Text style={[s.dot, { color: x.project ? c.accent : c.faint }]}>▸</Text>
                <Text numberOfLines={1} style={[s.name, s.flex]}>{x.name}</Text>
                <Text style={s.meta}>{x.project ? 'project ›' : '›'}</Text>
              </Pressable>)}
            </ScrollView>
            {place.up ? <KeyButton label="work here" tone="accent" accessibilityLabel={'Work here, in ' + place.path} disabled={busy}
              onPress={() => void work(place.path, folders.find(x => x.path === place.path))} />
            : <Text style={s.meta}>Open a folder to work in it.</Text>}
          </> : <ScrollView style={s.list} contentContainerStyle={{ gap: 10 }}>
            {!!problem && <View style={s.head}>
              <Text accessibilityLiveRegion="polite" style={[s.body, s.flex, { color: c.red }]}>▲ Your folders didn’t load. {problem}</Text>
              <Button label="retry" accessibilityLabel="Load folders again" disabled={busy}
                onPress={() => { setBusy(true); void retry().finally(() => setBusy(false)); }} />
            </View>}
            {start && <Used folder={folders.find(x => x.path === start.path)} name={start.name} path={start.path}
              first disabled={busy} onPress={known => void work(start.path, known)} />}
            <Pressable accessibilityRole="button" accessibilityLabel="Choose a folder" disabled={busy} onPress={() => void look()}
              style={({ pressed }) => [s.row, !start && { borderColor: c.accent }, pressed && { backgroundColor: c.raised }]}>
              <Text style={[s.dot, { color: c.accent }]}>+</Text>
              <View style={s.flex}>
                <Text style={s.name}>{start ? 'choose another folder' : 'choose a folder'}</Text>
                <Text numberOfLines={1} style={s.meta}>anywhere in your home folder on {host || 'this computer'}</Text>
              </View>
              {busy ? <ActivityIndicator color={c.accent} /> : <Text style={s.meta}>›</Text>}
            </Pressable>
            {folders.filter(x => x.path !== start?.path).map(folder => <Used key={folder.id} folder={folder} name={folder.name}
              path={folder.path} disabled={busy} onPress={known => void work(folder.path, known)} />)}
            <Pressable accessibilityRole="button" accessibilityLabel="Just chat, no folder" disabled={busy} onPress={() => pick()}
              style={({ pressed }) => [s.row, pressed && { backgroundColor: c.raised }]}>
              <Text style={[s.dot, { color: c.faint }]}>○</Text>
              <View style={s.flex}>
                <Text style={s.name}>just chat</Text>
                <Text style={s.meta}>no folder, no tools</Text>
              </View>
              <Text style={s.meta}>↵</Text>
            </Pressable>
          </ScrollView>}
        </View>
      </View>
    </Modal>
  );
}

function Used({ folder, name, path, first, disabled, onPress }: {
  folder?: Folder; name: string; path: string; first?: boolean; disabled: boolean; onPress: (known?: Folder) => void;
}) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={() => onPress(folder)}
      accessibilityLabel={'Work in ' + name + (first ? ', open on the computer' : '') + (folder?.ask === false ? ', has full access' : '')}
      style={({ pressed }) => [s.row, first && { borderColor: c.accent }, pressed && { backgroundColor: c.raised }]}>
      <Text style={[s.dot, { color: c.accent }]}>▸</Text>
      <View style={s.flex}>
        <Text style={s.name}>{name}{first ? <Text style={{ color: c.accent }}> · open on the computer</Text> : null}</Text>
        <Text numberOfLines={1} style={s.meta}>{path}</Text>
      </View>
      <Text style={s.meta}>↵</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: '#000000AA', justifyContent: 'flex-end', alignItems: 'center' },
  sheet: { width: '100%', maxWidth: 540, maxHeight: '88%', borderTopLeftRadius: 14, borderTopRightRadius: 14, backgroundColor: c.panel,
    borderWidth: 1, borderColor: c.line, padding: 20, paddingBottom: 40, gap: 12 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  title: { fontFamily: f.strong, fontSize: 17, color: c.text },
  body: { fontFamily: f.regular, fontSize: 13, color: c.soft, lineHeight: 20 },
  modes: { flexDirection: 'row', gap: 8 },
  mode: { flex: 1, minHeight: 42, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: c.line, borderRadius: 8 },
  modeOn: { borderColor: c.accent, backgroundColor: c.raised },
  modeText: { fontFamily: f.medium, fontSize: 13, color: c.muted },
  path: { fontFamily: f.medium, fontSize: 13, color: c.accent },
  list: { flexGrow: 0, flexShrink: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderColor: c.line, borderRadius: 8, padding: 12 },
  found: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44, paddingHorizontal: 6, borderRadius: 6 },
  dot: { fontSize: 14, fontFamily: f.strong },
  name: { fontFamily: f.medium, fontSize: 14, color: c.text },
  meta: { fontFamily: f.regular, fontSize: 12, color: c.muted },
});
