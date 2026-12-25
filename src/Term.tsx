// Small terminal-style pieces shared by every screen.
import React, { useEffect, useRef, useState } from 'react';
import * as Clipboard from 'expo-clipboard';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { colors as c, fonts as f, stateLook } from './theme';
import type { SessionState } from './protocol';

const SPIN = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

export function Spinner({ color = c.amber, size = 15 }: { color?: string; size?: number }) {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setFrame(n => (n + 1) % SPIN.length), 90);
    return () => clearInterval(timer);
  }, []);
  return <Text style={[s.glyph, { color, fontSize: size }]}>{SPIN[frame]}</Text>;
}

export function StateGlyph({ state, size = 15 }: { state: SessionState; size?: number }) {
  const look = stateLook[state];
  return state === 'working' ? <Spinner color={look.color} size={size} />
    : <Text style={[s.glyph, { color: look.color, fontSize: size }]}>{look.glyph}</Text>;
}

// A rule with a label in it: ── agents ─────────
export function Rule({ label, right }: { label?: string; right?: React.ReactNode }) {
  return (
    <View style={s.rule} accessibilityRole={label ? 'header' : undefined}>
      <View style={[s.line, { flex: 0, width: 14 }]} />
      {label ? <Text style={s.ruleText}>{label}</Text> : null}
      <View style={s.line} />
      {right}
    </View>
  );
}

// A bracketed text button: [ new session ]
export function Button({ label, onPress, tone = 'plain', disabled, accessibilityLabel, style }: {
  label: string; onPress: () => void; tone?: 'accent' | 'plain' | 'danger'; disabled?: boolean;
  accessibilityLabel?: string; style?: StyleProp<ViewStyle>;
}) {
  const color = tone === 'accent' ? c.accent : tone === 'danger' ? c.red : c.text;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress} hitSlop={6}
      style={({ pressed }) => [s.button, { borderColor: tone === 'plain' ? c.line : color },
        pressed && { backgroundColor: c.raised }, disabled && { opacity: 0.4 }, style]}>
      <Text style={[s.buttonText, { color }]}>{label}</Text>
    </Pressable>
  );
}

// A word button for the message box. It fills with its color and shrinks a little while pressed,
// and buzzes as soon as a finger lands on it.
export function KeyButton({ label, onPress, tone = 'plain', disabled, busy, accessibilityLabel, onTouch, small }: {
  label: string; onPress: () => void; tone?: 'accent' | 'plain'; disabled?: boolean; busy?: boolean;
  accessibilityLabel?: string; onTouch?: () => void; small?: boolean;
}) {
  const color = disabled && !busy ? c.faint : tone === 'accent' ? c.accent : c.text;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!disabled, busy: !!busy }} disabled={disabled || busy} hitSlop={8}
      onPressIn={onTouch} onPress={onPress}
      style={({ pressed }) => [s.key, small && s.keySmall,
        { borderColor: disabled && !busy ? c.line : tone === 'accent' ? c.accent : c.muted },
        pressed && { backgroundColor: tone === 'accent' ? c.accent : c.text, transform: [{ scale: 0.94 }] }]}>
      {({ pressed }) => <Text style={[s.keyText, small && s.keyTextSmall,
        { color: pressed ? c.onAccent : color }]}>{busy ? label + '…' : label}</Text>}
    </Pressable>
  );
}

// Copies text and says so for a moment.
export function CopyButton({ text, name, label = 'copy', onCopy }: { text: string; name: string; label?: string; onCopy?: () => void }) {
  const [note, setNote] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    onCopy?.();
    const ok = await Clipboard.setStringAsync(text).catch(() => false);
    setNote(ok ? 'copied ✓' : 'couldn’t copy');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setNote(''), 1600);
  }
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={note || name} onPress={() => void copy()} hitSlop={10}
      style={({ pressed }) => [s.copy, pressed && { backgroundColor: c.raised }]}>
      <Text accessibilityLiveRegion="polite" style={[s.copyText, !!note && { color: c.green }]}>{note || label}</Text>
    </Pressable>
  );
}

export function Code({ children }: { children: string }) {
  return (
    <View style={s.code}>
      <Text style={s.prompt}>$ </Text>
      <Text selectable style={s.codeText}>{children}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  // As tall as a line of the title beside it, so the two sit level.
  glyph: { fontFamily: f.strong, width: 16, lineHeight: 20, textAlign: 'center' },
  rule: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 22 },
  line: { flex: 1, height: 1, backgroundColor: c.line },
  ruleText: { fontFamily: f.medium, fontSize: 12, color: c.muted, letterSpacing: 0.4 },
  button: { borderWidth: 1, borderRadius: 6, minHeight: 44, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontFamily: f.strong, fontSize: 14 },
  key: { borderWidth: 1, borderRadius: 8, minHeight: 46, minWidth: 92, paddingHorizontal: 18,
    alignItems: 'center', justifyContent: 'center' },
  keySmall: { minHeight: 38, minWidth: 64, paddingHorizontal: 12 },
  keyText: { fontFamily: f.strong, fontSize: 16, letterSpacing: 0.5 },
  keyTextSmall: { fontSize: 14 },
  copy: { borderWidth: 1, borderColor: c.line, borderRadius: 5, paddingHorizontal: 9, paddingVertical: 4 },
  copyText: { fontFamily: f.medium, fontSize: 12, lineHeight: 17, color: c.soft },
  code: { flexDirection: 'row', backgroundColor: c.frame, borderWidth: 1, borderColor: c.line, borderRadius: 6, padding: 12 },
  prompt: { fontFamily: f.strong, fontSize: 13, color: c.accent },
  codeText: { flex: 1, fontFamily: f.regular, fontSize: 13, lineHeight: 19, color: c.text },
});
