import React, { useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Animated, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import {
  ArrowUp, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp,
  Undo2, Mic, Square,
} from 'lucide-react-native';
import { direction, selectionFor, type Direction, type Selection } from './controls';
import { colors as c, fonts as f, type Feedback } from './theme';

type Props = {
  busy: boolean;
  recording: boolean;
  preparing: boolean;
  canSend: boolean;
  compact: boolean;
  selection: Selection;
  setSelection: (value: Selection) => void;
  feedback: (value: Feedback) => void;
  scroll: (direction: 'up' | 'down') => void;
  undo: () => void;
  canUndo: boolean;
  talk: () => void;
  send: () => void;
};

export default function Joystick(props: Props) {
  const { busy, recording, canSend, canUndo, preparing, selection, compact, feedback } = props;
  const [hover, setHover] = useState<Direction | null>(null);
  const [down, setDown] = useState(false);
  const move = useRef(new Animated.ValueXY()).current;
  const latest = useRef(props);
  latest.current = props;
  const disabled = busy || preparing;

  function activate() {
    const p = latest.current;
    if (p.busy || p.preparing) return;
    if (p.recording) p.talk();
    else if (p.selection === 'send' && p.canSend) p.send();
    else if (p.selection === 'undo' && p.canUndo) p.undo();
    else p.talk();
  }

  const responder = useMemo(() => {
    let crossed = false;
    let last: Direction | null = null;
    function reset() {
      setHover(null);
      setDown(false);
      Animated.spring(move, { toValue: { x: 0, y: 0 }, speed: 28, bounciness: 7, useNativeDriver: false }).start();
    }
    return PanResponder.create({
      onStartShouldSetPanResponder: () => !latest.current.busy && !latest.current.preparing,
      onPanResponderGrant: () => {
        crossed = false;
        last = null;
        move.stopAnimation();
        setDown(true);
      },
      onPanResponderMove: (_, { dx, dy }) => {
        const p = latest.current;
        const d = direction(dx, dy);
        if (Math.hypot(dx, dy) > 12) crossed = true;
        if (p.recording) return;
        const amount = Math.min(1, (p.compact ? 14 : 25) / Math.max(1, Math.hypot(dx, dy)));
        move.setValue({ x: dx * amount, y: dy * amount });
        if (d !== last) {
          if (d) p.feedback('tick');
          setHover(d);
          last = d;
        }
      },
      onPanResponderRelease: (event, { dx, dy }) => {
        event.preventDefault();
        reset();
        const p = latest.current;
        if (!crossed && Math.hypot(dx, dy) < 12) return activate();
        if (p.recording || p.busy) return;
        const d = direction(dx, dy);
        p.setSelection(selectionFor(d, p.canSend, p.canUndo));
        if (d === 'up' || d === 'down') p.scroll(d);
        if ((d === 'right' && !p.canSend) || (d === 'left' && !p.canUndo)) p.feedback('error');
      },
      onPanResponderTerminate: () => { reset(); latest.current.setSelection(null); },
    });
  }, [move]);

  const active = hover ? selectionFor(hover, canSend, canUndo) : selection;
  const title = busy ? 'Thinking' : preparing ? 'One moment' : recording ? 'Stop' :
    selection === 'undo' ? 'Confirm undo' : selection === 'send' ? 'Confirm send' : 'Talk';
  const size = compact ? 96 : 152;
  const knob = compact ? 57 : 94;
  const icon = compact ? 26 : 38;
  const side = compact ? 48 : 58;

  return (
    <View style={[styles.row, { height: size + 34 }]}>
      <Pressable accessibilityLabel="Undo" accessibilityRole="button" disabled={!canUndo}
        onPress={props.undo} style={({ pressed }) => [styles.side, pressed && styles.pressed, !canUndo && styles.dim]}>
        <LinearGradient colors={active === 'undo' ? ['#4A4A4A', '#3A3A3A'] : ['#363636', '#2A2A2A']}
          style={[styles.key, { width: side, height: side }]}>
          <Undo2 color={active === 'undo' ? c.orange : c.text} size={24} strokeWidth={1.9} />
        </LinearGradient>
        <Text style={styles.caption}>Undo</Text>
      </Pressable>

      <View style={styles.center}>
        <View {...responder.panHandlers} accessible accessibilityRole="button" accessibilityLabel={title}
          accessibilityHint="Tap to start or stop recording. Slide left to undo or right to send. Tap again to confirm. Slide vertically to scroll."
          accessibilityState={{ disabled }} onAccessibilityTap={activate} testID="joystick"
          style={[styles.pad, { width: size, height: size, ...{ touchAction: 'none' } }]}>
          <LinearGradient pointerEvents="none" colors={['#3C3C3C', '#2C2C2C', '#1E1E1E']} style={styles.bezel}>
            <LinearGradient colors={['#161616', '#1C1C1C', '#232323']} style={styles.gate}>
              {!compact && <>
                <ChevronUp style={styles.up} size={19} color={hover === 'up' ? c.orange : c.faint} />
                <ChevronDown style={styles.down} size={19} color={hover === 'down' ? c.orange : c.faint} />
                <ChevronLeft style={styles.left} size={19} color={active === 'undo' ? c.orange : c.faint} />
                <ChevronRight style={styles.right} size={19} color={active === 'send' ? c.orange : c.faint} />
              </>}
              <Animated.View style={[styles.stick, { height: knob, width: knob,
                transform: [...move.getTranslateTransform(), { scale: down ? 0.94 : 1 }] }]}>
                <LinearGradient colors={recording ? ['#F0715F', '#C8412E'] : ['#FF923D', '#FF711B', '#ED5610']}
                  style={styles.thumb}>
                  {disabled ? <ActivityIndicator color={c.onOrange} /> : recording ? <Square color={c.onOrange} fill={c.onOrange} size={icon * 0.7} /> :
                    selection ? <Check size={icon} color={c.onOrange} strokeWidth={2.4} /> : <Mic size={icon} color={c.onOrange} strokeWidth={2.3} />}
                </LinearGradient>
              </Animated.View>
            </LinearGradient>
          </LinearGradient>
        </View>
        <Text style={styles.caption}>{title}</Text>
      </View>

      <Pressable accessibilityRole="button" accessibilityLabel="Send" disabled={!canSend} onPress={props.send}
        style={({ pressed }) => [styles.side, pressed && styles.pressed]}>
        <LinearGradient colors={active === 'send' ? ['#FF8C38', c.orange] : canSend ? ['#3E3E3E', '#303030'] : ['#2C2C2C', '#272727']}
          style={[styles.key, { width: side, height: side }, !canSend && styles.off]}>
          <ArrowUp size={25} color={active === 'send' ? c.onOrange : canSend ? c.orange : c.faint} strokeWidth={2.4} />
        </LinearGradient>
        <Text style={[styles.caption, !canSend && { color: c.faint }]}>Send</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginHorizontal: 8, maxWidth: 426, alignSelf: 'center', width: '100%' },
  side: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 10, paddingVertical: 9 },
  center: { alignItems: 'center', gap: 8 },
  key: { alignItems: 'center', justifyContent: 'center', borderRadius: 50, borderWidth: 1, borderColor: '#444444',
    boxShadow: '0 3px 0 #00000066, 0 5px 8px #00000040' },
  off: { boxShadow: '0 2px 0 #00000040' },
  caption: { color: c.soft, fontSize: 12, fontFamily: f.medium, lineHeight: 17, textTransform: 'lowercase' },
  pad: { borderRadius: 100, boxShadow: '0 6px 12px #00000059, 0 1px 2px #00000066' },
  bezel: { borderRadius: 100, flex: 1, padding: 5 },
  gate: { flex: 1, borderRadius: 100, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#111111' },
  up: { position: 'absolute', top: 1 },
  down: { position: 'absolute', bottom: 1 },
  left: { position: 'absolute', left: 1 },
  right: { position: 'absolute', right: 1 },
  stick: { borderRadius: 80, backgroundColor: '#BA3E0D', paddingBottom: 4, boxShadow: '0 6px 10px #000000A6' },
  thumb: { flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 80, borderWidth: 1.5, borderColor: '#FF934E', borderTopColor: '#FFD59D' },
  pressed: { opacity: 0.78, transform: [{ translateY: 2 }] },
  dim: { opacity: 0.42 },
});
