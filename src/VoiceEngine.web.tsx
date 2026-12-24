import React, { useEffect, useRef } from 'react';
import type { EngineProps } from './voice';

export default function VoiceEngine({ job, onReply }: EngineProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    function receive(event: MessageEvent) {
      if (event.source === frame.current?.contentWindow && event.origin === location.origin) onReply(event.data);
    }
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [onReply]);
  useEffect(() => {
    if (job) frame.current?.contentWindow?.postMessage({ type: 'audio', ...job }, location.origin);
  }, [job]);
  return <iframe src="/voice/index.html" aria-hidden tabIndex={-1} ref={frame}
    style={{ position: 'absolute', width: 2, height: 2, opacity: 0, pointerEvents: 'none' }} />;
}
