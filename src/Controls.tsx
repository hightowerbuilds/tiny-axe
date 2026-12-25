import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { ArrowUp, Mic, Square, Undo2 } from 'lucide-react-native';
import { colors as c, fonts as f } from './theme';

type Props = {
  busy: boolean;
  recording: boolean;
  preparing: boolean;
  canSend: boolean;
  canUndo: boolean;
  compact: boolean;
  talk: () => void;
  undo: () => void;
  send: () => void;
};

// One mic button: tap to start recording, tap again to stop. Undo and Send are plain taps.
export default function Controls({ busy, recording, preparing, canSend, canUndo, compact, talk, undo, send }: Props) {
  const waiting = busy || preparing;
  const label = busy ? 'Thinking' : preparing ? 'One moment' : recording ? 'Stop' : 'Talk';
  const mic = compact ? 72 : 96;
  const side = compact ? 46 : 54;
  return (
    <View style={s.row}>
      <Side label="Undo" disabled={!canUndo || recording} size={side} onPress={undo}>
        <Undo2 color={canUndo && !recording ? c.text : c.faint} size={22} strokeWidth={1.9} />
      </Side>
      <View style={s.center}>
        <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: waiting }}
          disabled={waiting} onPress={talk} testID="mic"
          style={({ pressed }) => [s.mic, { width: mic, height: mic }, recording && s.live, pressed && s.pressed]}>
          {waiting ? <ActivityIndicator color={c.onOrange} />
            : recording ? <Square color={c.onOrange} fill={c.onOrange} size={mic * 0.26} />
            : <Mic color={c.onOrange} size={mic * 0.38} strokeWidth={2.3} />}
        </Pressable>
        <Text style={s.caption}>{label.toLowerCase()}</Text>
      </View>
      <Side label="Send" disabled={!canSend} size={side} onPress={send} lit={canSend}>
        <ArrowUp color={canSend ? c.onOrange : c.faint} size={23} strokeWidth={2.4} />
      </Side>
    </View>
  );
}

function Side({ label, disabled, size, lit, onPress, children }: {
  label: string; disabled: boolean; size: number; lit?: boolean; onPress: () => void; children: React.ReactNode;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [s.side, pressed && s.pressed]}>
      <View style={[s.key, { width: size, height: size }, lit && s.lit, disabled && s.dim]}>{children}</View>
      <Text style={[s.caption, disabled && { color: c.faint }]}>{label.toLowerCase()}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', maxWidth: 426, alignSelf: 'center', width: '100%' },
  side: { flex: 1, alignItems: 'center', gap: 8, paddingVertical: 8 },
  center: { alignItems: 'center', gap: 8 },
  mic: { borderRadius: 100, backgroundColor: c.orange, alignItems: 'center', justifyContent: 'center' },
  live: { backgroundColor: c.red },
  key: { borderRadius: 100, borderWidth: 1, borderColor: c.line, backgroundColor: c.raised, alignItems: 'center', justifyContent: 'center' },
  lit: { backgroundColor: c.orange, borderColor: c.orange },
  dim: { opacity: 0.5 },
  pressed: { opacity: 0.75 },
  caption: { color: c.soft, fontSize: 12, fontFamily: f.medium, lineHeight: 17 },
});
