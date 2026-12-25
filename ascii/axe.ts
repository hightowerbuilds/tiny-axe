// An axe made of characters: a green head on a brown and orange handle. The app icon is one still
// frame of it (scripts/build-icon.mjs); at any time `t`, in seconds, it is somewhere in its swing.
export type Cell = { char: string; color: string; part: 'head' | 'handle' };

const GREEN = ['#4E9A5A', '#6CBD74', '#9CE5A0', '#D6FBD3'];
const WOOD = ['#8A4B22', '#B5632A', '#DB7E35', '#F2A35E'];
const HEAD = '=+*%#@';
const GRAIN = '|\\!|I\\';
export const LOOP = 2.6;
export const REST = 0.56;

const clamp = (n: number) => Math.min(1, Math.max(0, n));
const ease = (n: number) => { const x = clamp(n); return x * x * (3 - 2 * x); };
// The same place always gives the same number, so characters don't flicker at random.
const noise = (a: number, b: number) => { const n = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return n - Math.floor(n); };

// How far it leans: it lifts, chops, shivers and settles back.
export function lean(t: number) {
  const p = (t % LOOP) / LOOP;
  if (p < 0.3) return REST + 0.3 * ease(p / 0.3);
  if (p < 0.4) return REST + 0.3 - 0.75 * ((p - 0.3) / 0.1) ** 2;
  if (p < 0.55) return REST - 0.45 + 0.07 * Math.sin((p - 0.4) * 130) * (1 - (p - 0.4) / 0.15);
  return REST - 0.45 + 0.45 * ease((p - 0.55) / 0.35);
}

// The grid of characters, `aspect` being a character's width over its height. null is empty.
export function axe(cols: number, rows: number, aspect: number, angle: number, t: number): (Cell | null)[][] {
  const wide = cols * aspect;
  const size = Math.min(wide, rows);
  const cos = Math.cos(angle), sin = Math.sin(angle);
  // Where a bright band crosses the head.
  const gleam = ((t % LOOP) / LOOP) * 2.4 - 0.9;
  return Array.from({ length: rows }, (_, row) => Array.from({ length: cols }, (_, col) => {
    // Drawn with its blade to the left, then mirrored to point right.
    const px = (wide / 2 - (col + 0.5) * aspect) / size * 1.3 + 0.075;
    const py = (row + 0.5 - rows / 2) / size * 1.3 - 0.015;
    // Turned so the handle stands upright.
    const x = px * cos + py * sin - 0.12;
    const y = -px * sin + py * cos + 0.02;
    const shade = noise(col, row);

    const up = y + 0.24;
    const s = (0.05 - x) / 0.42;
    const half = s < 0 ? 0.095 : 0.095 + 0.185 * s ** 2.4;
    const edge = -0.42 + 0.75 * up * up;
    if (x > edge && x < 0.15 && Math.abs(up) < half) {
      const sharp = x - edge < 0.075;
      const shine = Math.abs(x + y * 0.6 + 0.35 - gleam) < 0.07;
      const level = shine || sharp ? 3 : s < 0.25 ? 0 : up < -0.02 ? 2 : 1;
      return { part: 'head', color: GREEN[level]!, char: sharp ? '#' : HEAD[Math.min(5, level + Math.floor(shade * 3))]! };
    }
    const bend = 0.035 * Math.sin((y + 0.4) * 3.4);
    const thick = 0.058 + (y > 0.4 ? 0.02 : 0);
    if (Math.abs(x - bend) < thick && y > -0.41 && y < 0.52) {
      const side = (x - bend) / thick;
      const level = side < -0.3 ? 3 : side < 0.35 ? 2 : shade > 0.5 ? 1 : 0;
      return { part: 'handle', color: WOOD[level]!, char: GRAIN[Math.floor(shade * GRAIN.length)]! };
    }
    return null;
  }));
}
