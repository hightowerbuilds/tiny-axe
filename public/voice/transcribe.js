import { configureWasm, initWhisper } from './runtime/index.js';

function reply(value) {
  if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(value));
  else if (window.parent !== window) window.parent.postMessage(value, location.origin);
}

configureWasm({ threads: false });
const engine = initWhisper({
  filePath: new URL('./runtime/tiny.en.bin', location.href).href,
  useGpu: false,
});
engine.then(() => reply({ type: 'ready' }), () => reply({ type: 'failed' }));

// Only audio bytes cross this in-process boundary. The recognizer never posts to a server.
async function transcribe({ id, data }) {
  try {
    const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
    const decoder = new OfflineAudioContext(1, 1, 16000);
    const audio = (await decoder.decodeAudioData(bytes.buffer)).getChannelData(0);
    if (audio.length < 4000 || !audio.some(n => Math.abs(n) > 0.008)) {
      return reply({ type: 'text', id, text: '' });
    }
    const model = await engine;
    const { result } = await model.transcribeData(audio, {
      language: 'en', maxThreads: 1, audioCtx: 'auto', temperature: 0, noContext: true,
    }).promise;
    reply({ type: 'text', id, text: result.trim() });
  } catch {
    reply({ type: 'failed', id });
  }
}

window.addEventListener('message', event => {
  if (event.source === window.parent && event.origin === location.origin && event.data?.type === 'audio') {
    void transcribe(event.data);
  }
});
window.tinyAxeAudio = transcribe;
