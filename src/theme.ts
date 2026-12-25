import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';
import type { SessionState } from './protocol';

// One dark surface, #242424, with a few raised panels and the Tiny Axe orange as the accent.
export const colors = {
  bg: '#242424', panel: '#2B2B2B', raised: '#333333', line: '#3A3A3A', frame: '#1B1B1B',
  text: '#E8E6E1', soft: '#C4C1BA', muted: '#8C8A85', faint: '#5E5C58',
  orange: '#F7691B', green: '#7FCB8A', amber: '#E8B44C', red: '#F0715F', blue: '#7AA7E0',
  onOrange: '#1E1E1E',
};
export const fonts = {
  regular: 'JetBrainsMono', medium: 'JetBrainsMonoMedium', strong: 'JetBrainsMonoBold',
};

// The inbox order: whatever needs you comes first, then finished work, then running agents.
export const STATE_ORDER: SessionState[] = ['failed', 'done', 'working', 'idle'];
export const stateLook: Record<SessionState, { glyph: string; color: string; label: string }> = {
  failed: { glyph: '▲', color: colors.red, label: 'needs you' },
  done: { glyph: '●', color: colors.green, label: 'done' },
  working: { glyph: '⠋', color: colors.amber, label: 'working' },
  idle: { glyph: '○', color: colors.faint, label: 'idle' },
};

export type Feedback = 'tick' | 'press' | 'mic' | 'sent' | 'error';
export function vibrate(kind: Feedback) {
  if (Platform.OS !== 'ios') return;
  const effect = kind === 'tick' ? Haptics.selectionAsync()
    : kind === 'press' ? Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
    : kind === 'mic' ? Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft)
    : Haptics.notificationAsync(kind === 'sent' ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Error);
  void effect.catch(() => undefined);
}
