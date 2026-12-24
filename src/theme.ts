import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

export const colors = {
  paper: '#F7F6EF', ink: '#193C32', green: '#205343', text: '#243A32',
  muted: '#63736B', mutedLight: '#89938A', line: '#DBDED4', orange: '#F7691B',
  white: '#FFFEF9', error: '#A73818',
};
export const fonts = {
  regular: 'DMRegular', medium: 'DMMedium', strong: 'DMBold', title: 'Fraunces',
};
export type Feedback = 'tick' | 'press' | 'sent' | 'error';
export function vibrate(kind: Feedback) {
  if (Platform.OS !== 'ios') return;
  const effect = kind === 'tick' ? Haptics.selectionAsync()
    : kind === 'press' ? Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
    : Haptics.notificationAsync(kind === 'sent' ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Error);
  void effect.catch(() => undefined);
}
