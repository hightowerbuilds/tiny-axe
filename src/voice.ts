export type Phase = 'idle' | 'preparing' | 'listening' | 'finishing';
export type Recording = { id: number; data: string };
export type Reply =
  | { type: 'ready' }
  | { type: 'text'; id: number; text: string }
  | { type: 'failed'; id?: number };

export type EngineProps = {
  job: Recording | null;
  onReply: (message: Reply) => void;
};

export function appendSpeech(original: string, transcript: string) {
  return original + (original && !/\s$/.test(original) && transcript ? ' ' : '') + transcript;
}
