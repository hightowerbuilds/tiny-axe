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
        <LinearGradient colors={active === 'undo' ? [c.green, c.ink] : ['#FFFFFC', '#E5E6DF']}
          style={[styles.key, { width: side, height: side }]}>
          <Undo2 color={active === 'undo' ? 'white' : c.ink} size={25} strokeWidth={1.9} />
        </LinearGradient>
        <Text style={styles.caption}>Undo</Text>
      </Pressable>

      <View style={styles.center}>
        <View {...responder.panHandlers} accessible accessibilityRole="button" accessibilityLabel={title}
          accessibilityHint="Tap to start or stop recording. Slide left to undo or right to send. Tap again to confirm. Slide vertically to scroll."
          accessibilityState={{ disabled }} onAccessibilityTap={activate} testID="joystick"
          style={[styles.pad, { width: size, height: size, ...{ touchAction: 'none' } }]}>
          <LinearGradient pointerEvents="none" colors={['#E0E2D9', '#FBFAF2', '#FFFFFF']} style={styles.bezel}>
            <LinearGradient colors={['#112F27', '#215141', '#2B5A49']} style={styles.gate}>
              {!compact && <>
                <ChevronUp style={styles.up} size={19} color={hover === 'up' ? 'white' : '#A2B8A8'} />
                <ChevronDown style={styles.down} size={19} color={hover === 'down' ? 'white' : '#A2B8A8'} />
                <ChevronLeft style={styles.left} size={19} color={active === 'undo' ? 'white' : '#A2B8A8'} />
                <ChevronRight style={styles.right} size={19} color={active === 'send' ? 'white' : '#A2B8A8'} />
              </>}
              <Animated.View style={[styles.stick, { height: knob, width: knob,
                transform: [...move.getTranslateTransform(), { scale: down ? 0.94 : 1 }] }]}>
                <LinearGradient colors={recording ? ['#EB6644', '#C0341E'] : ['#FF923D', '#FF711B', '#ED5610']}
                  style={styles.thumb}>
                  {disabled ? <ActivityIndicator color="white" /> : recording ? <Square color="white" fill="white" size={icon * 0.7} /> :
                    selection ? <Check size={icon} color="white" strokeWidth={2.4} /> : <Mic size={icon} color="white" strokeWidth={2.3} />}
                </LinearGradient>
              </Animated.View>
            </LinearGradient>
          </LinearGradient>
        </View>
        <Text style={styles.caption}>{title}</Text>
      </View>

      <Pressable accessibilityRole="button" accessibilityLabel="Send" disabled={!canSend} onPress={props.send}
        style={({ pressed }) => [styles.side, pressed && styles.pressed]}>
        <LinearGradient colors={active === 'send' ? ['#FF8C38', c.orange] : canSend ? ['#317357', c.ink] : ['#E5E8DF', '#DDE2D8']}
          style={[styles.key, { width: side, height: side }, !canSend && styles.off]}>
          <ArrowUp size={26} color={canSend ? 'white' : '#718276'} strokeWidth={2.4} />
        </LinearGradient>
        <Text style={[styles.caption, !canSend && { color: c.muted }]}>Send</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginHorizontal: 8, maxWidth: 426, alignSelf: 'center', width: '100%' },
  side: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 10, paddingVertical: 9 },
  center: { alignItems: 'center', gap: 8 },
  key: { alignItems: 'center', justifyContent: 'center', borderRadius: 50, borderWidth: 1, borderColor: '#1A3A281F',
    boxShadow: '0 3px 0 #19392820, 0 5px 7px #2233280C' },
  off: { boxShadow: '0 2px 0 #19392818' },
  caption: { color: c.ink, fontSize: 14, fontFamily: f.strong, lineHeight: 19 },
  pad: { borderRadius: 100, boxShadow: '0 5px 9px #102A1F1F, 0 1px 2px #102A1F22' },
  bezel: { borderRadius: 100, flex: 1, padding: 5 },
  gate: { flex: 1, borderRadius: 100, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#113128' },
  up: { position: 'absolute', top: 1 },
  down: { position: 'absolute', bottom: 1 },
  left: { position: 'absolute', left: 1 },
  right: { position: 'absolute', right: 1 },
  stick: { borderRadius: 80, backgroundColor: '#BA3E0D', paddingBottom: 4, boxShadow: '0 6px 9px #0C20198C' },
  thumb: { flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 80, borderWidth: 1.5, borderColor: '#FF934E', borderTopColor: '#FFD59D' },
  pressed: { opacity: 0.78, transform: [{ translateY: 2 }] },
  dim: { opacity: 0.42 },
});
