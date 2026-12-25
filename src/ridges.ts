// The same ramp as the Thinking ridges, from empty sky to dense rock.
export const RAMP = [' ', '.', '·', ':', '-', '=', '+', '*', 'x', '#', '%', '@'];
// Letters only use the dense end, so the word stays readable while it moves.
const INK = RAMP.slice(5);

// A five-row block font, just the letters the buttons need. # is ink, . is empty.
const FONT: Record<string, string[]> = {
  S: ['.###', '#...', '.##.', '...#', '###.'],
  E: ['####', '#...', '###.', '#...', '####'],
  N: ['#..#', '##.#', '#.##', '#..#', '#..#'],
  D: ['###.', '#..#', '#..#', '#..#', '###.'],
  O: ['.##.', '#..#', '#..#', '#..#', '.##.'],
};
export const ROWS = 5;

// Draws a word in the block font, filling each lit cell with a ridge glyph.
// JetBrains Mono gives every glyph the same width, so plain text lines up without measuring.
// "rise" sends the ridges upward through the letters, "sink" downward, "rest" holds still dots.
export function asciiWord(word: string, t: number, motion: 'rise' | 'sink' | 'rest') {
  const letters = [...word.toUpperCase()].map(ch => FONT[ch] ?? FONT.O!);
  const dir = motion === 'rise' ? 1 : -1;
  const rows: string[] = [];
  for (let y = 0; y < ROWS; y++) {
    let line = '';
    letters.forEach((glyph, i) => {
      if (i) line += ' ';
      for (let x = 0; x < glyph[y]!.length; x++) {
        if (glyph[y]![x] !== '#') { line += ' '; continue; }
        if (motion === 'rest') { line += '·'; continue; }
        const col = i * 5 + x;
        const d = 0.5 + 0.32 * Math.sin(col * 0.55 + t * 3.1 + dir * y * 1.2)
          + 0.18 * Math.sin(col * 1.7 - t * 1.9 + dir * y * 0.7 + 1.3);
        line += INK[Math.max(0, Math.min(INK.length - 1, Math.floor(d * INK.length)))];
      }
    });
    rows.push(line);
  }
  return rows;
}
