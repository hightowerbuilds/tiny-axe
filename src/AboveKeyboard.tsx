import React, { useEffect, useRef, useState } from 'react';
import { Keyboard, LayoutAnimation, Platform, View, type KeyboardEvent, type StyleProp, type ViewStyle } from 'react-native';
import { covered } from './keyboard';

// Keeps what is inside above the iOS keyboard. React Native's KeyboardAvoidingView goes by where a
// view is in its parent, which is wrong below a header; this goes by where it is on the screen.
export default function AboveKeyboard({ style, children }: { style?: StyleProp<ViewStyle>; children: React.ReactNode }) {
  const view = useRef<React.ComponentRef<typeof View>>(null);
  const keyboard = useRef<KeyboardEvent | null>(null);
  const [room, setRoom] = useState(0);

  function fit() {
    const event = keyboard.current;
    if (!event) { setRoom(0); return; }
    view.current?.measureInWindow((_x, y, _width, height) => {
      // The keyboard may have gone or changed while measuring.
      if (keyboard.current === event) setRoom(covered({ y, height }, event.endCoordinates));
    });
  }
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    const move = (event: KeyboardEvent, shown: boolean) => {
      keyboard.current = shown ? event : null;
      if (event.duration > 10) LayoutAnimation.configureNext({ duration: event.duration, update: { type: 'keyboard', duration: event.duration } });
      fit();
    };
    // A floating or split iPad keyboard counts as hidden: it covers no fixed place.
    const listeners = [
      Keyboard.addListener('keyboardWillShow', event => move(event, true)),
      Keyboard.addListener('keyboardWillHide', event => move(event, false)),
    ];
    return () => listeners.forEach(x => x.remove());
  }, []);

  // Turning the iPad changes the view's place with the keyboard still up.
  return <View ref={view} collapsable={false} onLayout={fit} style={[style, { paddingBottom: room }]}>{children}</View>;
}
