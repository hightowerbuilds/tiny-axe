import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Axe from './Axe';
import Markdown from './Markdown';
import type { DogEar, Request } from './protocol';
import { providerColor, type Ask } from './sessions';
import { Button, CopyButton, Rule } from './Term';
import { colors as c, fonts as f, type Feedback } from './theme';
import { stamp } from './time';
import { outline } from './outline';

type Props = {
  ask: Ask;
  host: string;
  feedback: (kind: Feedback) => void;
  // Opens the chat a dog ear came from, at that piece.
  onOpen: (dogear: DogEar) => void;
  // Only the pieces from one chat, when opened from its axe.
  only?: { thread: string; title: string };
  onAll: () => void;
};

// Pieces of chats saved with the axe. New ones land on top; move them under headings to
// build an outline, and copy the whole thing as Markdown.
export default function DogEars({ ask, host, feedback, onOpen, only, onAll }: Props) {
  const [items, setItems] = useState<DogEar[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [heading, setHeading] = useState<string | null>(null);
  // Removing takes a second tap, because a dog ear may be the only copy left.
  const [removing, setRemoving] = useState('');

  async function change(body: Request) {
    setBusy(true);
    setError('');
    try {
      const reply = await ask(body);
      if (reply?.kind === 'dogears') setItems(reply.dogears);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t reach your computer.');
      return false;
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => { void change({ kind: 'dogears' }); }, []);

  // One chat's pieces show without headings or arrows, since the order belongs to the whole list.
  const shown = only ? items?.filter(x => x.thread === only.thread) : items;

  function move(index: number, by: number) {
    const ids = items!.map(x => x.id);
    const [id] = ids.splice(index, 1);
    ids.splice(index + by, 0, id!);
    feedback('tick');
    void change({ kind: 'order-dogears', ids });
  }
  function remove(id: string) {
    feedback('press');
    if (removing !== id) { setRemoving(id); return; }
    setRemoving('');
    void change({ kind: 'undogear', id });
  }
  async function addHeading() {
    const text = heading?.trim();
    if (!text) { setHeading(null); return; }
    if (await change({ kind: 'dogear-heading', text })) setHeading(null);
  }

  return (
    <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={busy && !!items?.length} onRefresh={() => void change({ kind: 'dogears' })} tintColor={c.orange} />}>
      <View style={s.head}>
        <Text accessibilityRole="header" style={s.title}>dog ears</Text>
        {!!shown?.length && <CopyButton text={outline(shown)} label="copy all" name="Copy all dog ears" onCopy={() => feedback('press')} />}
      </View>
      {only && <View style={s.head}>
        <Text numberOfLines={1} style={[s.body, s.flex]}>from <Text style={{ color: c.text }}>{only.title}</Text></Text>
        <Button label="show all" accessibilityLabel="Show all dog ears" onPress={onAll} />
      </View>}
      {!!error && <Text accessibilityLiveRegion="polite" style={[s.body, { color: c.red }]}>▲ {error}</Text>}
      {!items || !shown ? (!error && <ActivityIndicator color={c.orange} style={{ marginTop: 30 }} />)
      : <>
        {!shown.length && <View style={s.empty}>
          <Text style={s.emptyTitle}><Text style={{ color: c.orange }}>❯ </Text>nothing saved {only ? 'from this chat' : 'yet'}</Text>
          <View style={s.hint}><Axe on size={16} />
            <Text style={[s.body, s.flex]}>Tap the axe beside any part of a reply to save it here, on {host || 'your computer'}.</Text>
          </View>
        </View>}
        {only ? null : heading === null
          ? <Button label="+ heading" accessibilityLabel="Add a heading" onPress={() => setHeading('')} style={{ alignSelf: 'flex-start' }} />
          : <View style={s.head}>
              <TextInput value={heading} onChangeText={setHeading} autoFocus maxLength={120} returnKeyType="done"
                onSubmitEditing={() => void addHeading()} placeholder="heading" placeholderTextColor={c.faint}
                selectionColor={c.orange} keyboardAppearance="dark" accessibilityLabel="Heading" style={s.field} />
              <Button label="add" tone="accent" accessibilityLabel="Save heading" disabled={busy} onPress={() => void addHeading()} />
            </View>}
        {shown.map((item, i) => {
          const name = item.text.replace(/\s+/g, ' ').slice(0, 40);
          const tools = <View style={s.tools}>
            {!only && <><Tool label="↑" name={'Move up: ' + name} disabled={busy || i === 0} onPress={() => move(i, -1)} />
            <Tool label="↓" name={'Move down: ' + name} disabled={busy || i === items.length - 1} onPress={() => move(i, 1)} /></>}
            <Tool label={removing === item.id ? 'remove?' : '✕'} danger={removing === item.id} disabled={busy}
              name={(removing === item.id ? 'Confirm removing: ' : 'Remove: ') + name} onPress={() => remove(item.id)} />
          </View>;
          if (item.kind === 'heading') return <View key={item.id} style={s.heading}>
            <Rule />
            <View style={s.head}><Text accessibilityRole="header" style={s.headingText}>{item.text}</Text>{tools}</View>
          </View>;
          return <View key={item.id} style={s.card}>
            <Pressable accessibilityRole="button" disabled={!item.thread} onPress={() => onOpen(item)} hitSlop={6}
              accessibilityLabel={item.thread ? `Open in chat: ${name}, from ${item.title}` : `From ${item.title}, a chat that is gone`}
              style={({ pressed }) => [s.from, pressed && { opacity: 0.6 }]}>
              {item.provider && <Text style={[s.dot, { color: providerColor[item.provider] }]}>●</Text>}
              <Text numberOfLines={1} style={s.chat}>{item.title}</Text>
              <Text style={s.meta}>{stamp(item.created)}{item.thread ? ' ›' : ''}</Text>
            </Pressable>
            <Markdown text={item.text} feedback={feedback} flush />
            <View style={s.foot}>
              <CopyButton text={item.text} name={'Copy: ' + name} onCopy={() => feedback('press')} />
              {tools}
            </View>
          </View>;
        })}
      </>}
    </ScrollView>
  );
}

function Tool({ label, name, onPress, disabled, danger }: {
  label: string; name: string; onPress: () => void; disabled?: boolean; danger?: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={name} accessibilityState={{ disabled: !!disabled }}
      disabled={disabled} onPress={onPress} hitSlop={4}
      style={({ pressed }) => [s.tool, pressed && { backgroundColor: c.raised }]}>
      <Text style={[s.toolText, disabled && { color: c.faint }, danger && { color: c.red }]}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 18, paddingBottom: 32, gap: 14 },
  title: { flex: 1, fontFamily: f.strong, fontSize: 17, color: c.text },
  body: { fontFamily: f.regular, fontSize: 13, color: c.soft, lineHeight: 20 },
  empty: { gap: 10, marginTop: 4, padding: 16, borderWidth: 1, borderColor: c.line, borderStyle: 'dashed', borderRadius: 8 },
  emptyTitle: { fontFamily: f.strong, fontSize: 15, color: c.text },
  hint: { flexDirection: 'row', gap: 12 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  field: { flex: 1, minWidth: 0, fontFamily: f.regular, fontSize: 15, color: c.text, borderWidth: 1, borderColor: c.orange, borderRadius: 6,
    paddingHorizontal: 12, minHeight: 44, outlineWidth: 0 },
  heading: { marginTop: 8, gap: 4 },
  headingText: { flex: 1, fontFamily: f.strong, fontSize: 16, lineHeight: 23, color: c.orange },
  from: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: c.line },
  dot: { fontFamily: f.strong, fontSize: 12 },
  chat: { flex: 1, fontFamily: f.strong, fontSize: 13, color: c.text },
  card: { backgroundColor: c.panel, borderWidth: 1, borderColor: c.line, borderRadius: 8, padding: 14, gap: 10 },
  meta: { fontFamily: f.regular, fontSize: 12, color: c.muted },
  foot: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  tools: { flexDirection: 'row', gap: 4 },
  tool: { minWidth: 38, minHeight: 38, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  toolText: { fontFamily: f.strong, fontSize: 15, color: c.muted },
});
