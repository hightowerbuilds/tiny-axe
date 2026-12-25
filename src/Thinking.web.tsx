import React from 'react';
import { THINKING_HTML } from './ascii.generated';

// Web preview: the same page in a sandboxed iframe with scripts but no access to the app.
export default function Thinking() {
  return <iframe srcDoc={THINKING_HTML} sandbox="allow-scripts" aria-hidden tabIndex={-1} data-testid="thinking-art"
    style={{ height: 56, width: '100%', border: 0, background: 'transparent', pointerEvents: 'none', display: 'block' }} />;
}
