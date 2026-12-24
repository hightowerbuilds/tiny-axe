export type Direction = 'left' | 'right' | 'up' | 'down';
export type Selection = 'undo' | 'send' | null;

export function direction(dx: number, dy: number): Direction | null {
  if (Math.hypot(dx, dy) < 20) return null;
  if (Math.abs(dx) > Math.abs(dy) * 1.2) return dx < 0 ? 'left' : 'right';
  if (Math.abs(dy) > Math.abs(dx) * 1.2) return dy < 0 ? 'up' : 'down';
  return null;
}

export function selectionFor(dir: Direction | null, canSend: boolean, canUndo: boolean): Selection {
  if (dir === 'left' && canUndo) return 'undo';
  if (dir === 'right' && canSend) return 'send';
  return null;
}

export function appendSpeech(original: string, transcript: string) {
  return original + (original && !/\s$/.test(original) && transcript ? ' ' : '') + transcript;
}
