// Draws the app icon from ascii/axe.ts: `node scripts/build-icon.mjs [out.png]`.
// With --frames <folder> it writes the animation's frames there instead, to look at.
import { build } from 'esbuild';
import { webkit } from 'playwright';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = new URL('..', import.meta.url);
const at = path => fileURLToPath(new URL(path, root));
const { outputFiles } = await build({ entryPoints: [at('ascii/axe.ts')], bundle: true, format: 'iife', globalName: 'Art', write: false });
const font = (await readFile(at('node_modules/@expo-google-fonts/jetbrains-mono/800ExtraBold/JetBrainsMono_800ExtraBold.ttf'))).toString('base64');
const browser = await webkit.launch();
const page = await browser.newPage();
await page.setContent('<canvas></canvas>');
await page.addScriptTag({ content: outputFiles[0].text });
await page.evaluate(async data => {
  const face = new FontFace('Axe', `url(data:font/ttf;base64,${data})`);
  document.fonts.add(await face.load());
}, font);

async function draw(size, t, still) {
  const url = await page.evaluate(({ size, t, still }) => {
    const canvas = document.querySelector('canvas');
    canvas.width = canvas.height = size;
    // The icon has to be opaque: iOS rounds the corners itself.
    const g = canvas.getContext('2d', { alpha: false });
    g.fillStyle = '#1B1B1B';
    g.fillRect(0, 0, size, size);
    const rows = 24, cols = 40;
    const h = size / rows, w = size / cols;
    g.font = `${h * 1.02}px Axe`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    Art.axe(cols, rows, w / h, still ? Art.REST : Art.lean(t), t).forEach((line, y) => line.forEach((cell, x) => {
      if (!cell) return;
      // A dim block behind each character keeps the shape clear when the icon is tiny.
      g.fillStyle = cell.color;
      g.globalAlpha = 0.42;
      g.fillRect(Math.floor(x * w), Math.floor(y * h), Math.ceil(w) + 1, Math.ceil(h) + 1);
      g.globalAlpha = 1;
      g.fillText(cell.char, (x + 0.5) * w, (y + 0.54) * h);
    }));
    return canvas.toDataURL('image/png');
  }, { size, t, still });
  return Buffer.from(url.split(',')[1], 'base64');
}

const frames = process.argv.indexOf('--frames');
if (frames > 0) {
  for (let i = 0; i < 39; i++) await writeFile(join(process.argv[frames + 1], String(i).padStart(3, '0') + '.png'), await draw(440, i / 15, false));
} else {
  await writeFile(process.argv[2] ?? at('assets/icon.png'), await draw(1024, 1.0, true));
}
await browser.close();
