// Small terminal-style pieces shared by every screen.
import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { colors as c, fonts as f, stateLook } from './theme';
import type { SessionState } from './protocol';
import { asciiWord } from './ridges';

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
  const color = tone === 'accent' ? c.orange : tone === 'danger' ? c.red : c.text;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress} hitSlop={6}
      style={({ pressed }) => [s.button, { borderColor: tone === 'plain' ? c.line : color },
        pressed && { backgroundColor: c.raised }, disabled && { opacity: 0.4 }, style]}>
      <Text style={[s.buttonText, { color }]}>{label}</Text>
    </Pressable>
  );
}

function useClock(running: boolean, fps: number) {
  const [t, setT] = useState(0);
  const [still, setStill] = useState(false);
  useEffect(() => {
    let alive = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(v => { if (alive) setStill(v); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    if (!running || still) return;
    const start = Date.now();
    const timer = setInterval(() => setT((Date.now() - start) / 1000), 1000 / fps);
    return () => clearInterval(timer);
  }, [running, still, fps]);
  return t;
}

// A button whose word is drawn in big block letters made of animated ASCII ridges.
export function AsciiButton({ word, onPress, motion, tone = 'plain', disabled, busy, accessibilityLabel, size = 11 }: {
  word: string; size?: number; onPress: () => void; motion: 'rise' | 'sink'; tone?: 'accent' | 'plain';
  disabled?: boolean; busy?: boolean; accessibilityLabel?: string;
}) {
  const live = !disabled || !!busy;
  const t = useClock(live, busy ? 20 : 11) * (busy ? 2.4 : 1);
  const color = disabled && !busy ? c.faint : tone === 'accent' ? c.orange : c.soft;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? word}
      accessibilityState={{ disabled: !!disabled, busy: !!busy }} disabled={disabled} onPress={onPress} hitSlop={8}
      style={({ pressed }) => [s.ascii, pressed && { backgroundColor: c.raised }]}>
      <View accessible={false} importantForAccessibility="no-hide-descendants">
        {asciiWord(word, t, live ? motion : 'rest').map((row, i) =>
          <Text key={i} style={[s.letters, { color, fontSize: size, lineHeight: size, letterSpacing: size * 0.22 }]}>{row}</Text>)}
      </View>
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
  glyph: { fontFamily: f.strong, width: 16, textAlign: 'center' },
  rule: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 22 },
  line: { flex: 1, height: 1, backgroundColor: c.line },
  ruleText: { fontFamily: f.medium, fontSize: 12, color: c.muted, letterSpacing: 0.4 },
  button: { borderWidth: 1, borderRadius: 6, minHeight: 44, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontFamily: f.strong, fontSize: 14 },
  ascii: { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 4, alignItems: 'center', justifyContent: 'center',
    minHeight: 44 },
  letters: { fontFamily: f.strong },
  code: { flexDirection: 'row', backgroundColor: c.frame, borderWidth: 1, borderColor: c.line, borderRadius: 6, padding: 12 },
  prompt: { fontFamily: f.strong, fontSize: 13, color: c.orange },
  codeText: { flex: 1, fontFamily: f.regular, fontSize: 13, lineHeight: 19, color: c.text },
});
