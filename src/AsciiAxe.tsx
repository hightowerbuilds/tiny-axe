import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, StyleSheet, Text, View } from 'react-native';
import { axe, lean, REST, type Cell } from '../ascii/axe';
import { fonts as f } from './theme';

const ROWS = 14, COLS = 28;
const FONT = 10, LINE = 12;
const FRAME_MS = 80;
// A JetBrains Mono character is 0.6 of its size wide.
const ASPECT = FONT * 0.6 / LINE;

// Neighbours of one color become one piece of text.
function runs(line: (Cell | null)[]) {
  const out: { text: string; color?: string }[] = [];
  for (const cell of line) {
    const before = out.at(-1);
    if (before && before.color === cell?.color) before.text += cell?.char ?? ' ';
    else out.push({ text: cell?.char ?? ' ', color: cell?.color });
  }
  return out;
}

// The axe from the app icon, chopping. It holds still for anyone who asked their phone for less motion.
export default function AsciiAxe() {
  const [t, setT] = useState<number | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled().catch(() => false).then(still => {
      if (!alive || still) return;
      const start = Date.now();
      timer = setInterval(() => setT((Date.now() - start) / 1000), FRAME_MS);
    });
    return () => { alive = false; clearInterval(timer); };
  }, []);
  const grid = axe(COLS, ROWS, ASPECT, t === null ? REST : lean(t), t ?? 1);
  return (
    <View testID="ascii-axe" pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      aria-hidden style={s.frame}>
      {grid.map((line, i) => <Text key={i} allowFontScaling={false} style={s.line}>
        {runs(line).map((run, j) => <Text key={j} style={run.color ? { color: run.color, backgroundColor: run.color + '55' } : undefined}>{run.text}</Text>)}
      </Text>)}
    </View>
  );
}

const s = StyleSheet.create({
  frame: { alignSelf: 'center', width: COLS * FONT * 0.6 + 4, height: ROWS * LINE },
  line: { fontFamily: f.strong, fontSize: FONT, lineHeight: LINE, height: LINE, whiteSpace: 'pre' } as object,
});
