import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// Only Expo Go and the web preview need the browser runtime. Native builds use Apple Speech.
const target = fileURLToPath(new URL('../public/voice/runtime/', import.meta.url));
const source = dirname(fileURLToPath(import.meta.resolve('@fugood/node-whisper-wasm')));
await mkdir(join(target, 'wasm'), { recursive: true });
for (const name of ['index.js', 'worker.js', 'wasm/whisper-node.js', 'wasm/whisper-node.wasm']) {
  await copyFile(join(source, name), join(target, name));
}
const file = join(target, 'tiny.en.bin');
const matches = data => createHash('sha256').update(data).digest('hex') ===
  'c77c5766f1cef09b6b7d47f21b546cbddd4157886b3b5d6d4f709e91e66c7c2b';
if (!matches(await readFile(file).catch(() => Buffer.alloc(0)))) {
  console.log('Downloading Whisper Tiny English for local transcription (32 MB)…');
  const response = await fetch('https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.en-q5_1.bin');
  if (!response.ok) throw new Error('Cannot download speech model (' + response.status + ').');
  const data = new Uint8Array(await response.arrayBuffer());
  if (!matches(data)) throw new Error('Unexpected speech model. Check the download before retrying.');
  await writeFile(file, data);
}
