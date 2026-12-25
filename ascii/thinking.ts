// Runs inside a WebView (or an iframe on web), where Canvas text measurement exists.
// Pretext measures each glyph of the ramp once in a proportional font. Every frame then
// fills each row with glyphs placed at their measured widths, so the ridges stay continuous.
import { prepareWithSegments } from '@chenglou/pretext';

const FONT = '500 10px "Helvetica Neue", Helvetica, Arial, sans-serif';
const LINE = 8;
// From empty sky to dense rock. Spaces separate glyphs so Pretext gives one segment each.
const RAMP = ['.', '·', ':', '-', '=', '+', '*', 'x', '#', '%', '@'];
const INK = [25, 60, 50];
const ORANGE = [247, 105, 27];
const SNOW = [137, 147, 138];

const canvas = document.createElement('canvas');
document.body.append(canvas);
const ctx = canvas.getContext('2d')!;
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

function measureRamp() {
  const prepared = prepareWithSegments(RAMP.join(' '), FONT);
  const widths = new Map<string, number>();
  prepared.segments.forEach((segment, i) => {
    if (prepared.kinds[i] === 'text') widths.set(segment, prepared.widths[i]!);
  });
  const space = prepared.widths[prepared.kinds.indexOf('space')] ?? 3;
  return { widths, space };
}
const { widths, space } = measureRamp();

let width = 0;
let height = 0;
function resize() {
  const ratio = devicePixelRatio || 1;
  width = innerWidth;
  height = innerHeight;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  canvas.style.width = width + 'px';
  canvas.style.height = height + 'px';
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.font = FONT;
  ctx.textBaseline = 'top';
}

// Two ridgelines drifting at different speeds give a little parallax.
function ridge(x: number, t: number, speed: number, scale: number) {
  const u = x / width;
  return 0.5 + scale * (0.28 * Math.sin(u * 7.1 + t * speed)
    + 0.16 * Math.sin(u * 13.7 - t * speed * 0.6 + 1.3)
    + 0.08 * Math.sin(u * 29.3 + t * speed * 1.7 + 2.1));
}

// Fixed grain per spot on the slope, so rock texture drifts with the ridge instead of flickering.
function grain(x: number, y: number) {
  const n = Math.sin(Math.floor(x / 4) * 12.9898 + y * 78.233) * 43758.5453;
  return n - Math.floor(n);
}

function density(x: number, y: number, t: number) {
  const v = y / height;
  const far = ridge(x, t, 0.35, 0.9) - 0.12;
  const near = ridge(x + width * 0.37, t, 0.8, 1.1) + 0.12;
  let d = 0;
  if (v > far) d = Math.max(d, 0.2 + 0.3 * Math.min(1, (v - far) * 3));
  if (v > near) d = Math.max(d, 0.45 + 0.35 * Math.min(1, (v - near) * 4));
  return d * (0.7 + 0.3 * grain(x + t * 40, y));
}

function draw(time: number) {
  const t = time / 1000;
  ctx.clearRect(0, 0, width, height);
  // A soft light sweeps across while Claude works.
  const sweep = ((t * 0.35) % 1.4 - 0.2) * width;
  for (let row = 0; row * LINE < height; row++) {
    const y = row * LINE;
    let x = 0;
    while (x < width) {
      const d = density(x, y + LINE / 2, t);
      if (d <= 0.02) { x += space; continue; }
      const glyph = RAMP[Math.min(RAMP.length - 1, Math.floor(d * RAMP.length))]!;
      const glow = Math.max(0, 1 - Math.abs(x - sweep) / (width * 0.12));
      const peak = d < 0.4 && y < height * 0.45;
      const base = peak ? SNOW : INK;
      const rgb = base.map((c, i) => Math.round(c + (ORANGE[i]! - c) * glow));
      ctx.fillStyle = 'rgba(' + rgb.join(',') + ',' + (0.35 + 0.65 * Math.max(d, glow)).toFixed(2) + ')';
      ctx.fillText(glyph, x, y);
      x += widths.get(glyph) ?? space;
    }
  }
}

let last = 0;
function frame(time: number) {
  // About 30 frames a second is plenty for drifting ridges and saves battery.
  if (time - last > 33) { last = time; draw(time); }
  requestAnimationFrame(frame);
}

addEventListener('resize', () => { resize(); draw(performance.now()); });
resize();
if (still) draw(4000);
else requestAnimationFrame(frame);
