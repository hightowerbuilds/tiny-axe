// A small Markdown reader for agent replies: the parts Claude, Codex and Gemini actually use.
// Pure functions, so the tests can run without React Native.

export type Span = { text: string; bold?: boolean; italic?: boolean; strike?: boolean; code?: boolean; href?: string };
export type Item = { depth: number; marker: string; spans: Span[] };
export type Block =
  | { kind: 'heading'; level: number; spans: Span[] }
  | { kind: 'paragraph'; spans: Span[] }
  | { kind: 'list'; items: Item[] }
  | { kind: 'excerpt'; path: string; note: string; text: string }
  | { kind: 'code'; lang: string; text: string }
  | { kind: 'quote'; spans: Span[] }
  | { kind: 'table'; head: string[]; rows: string[][] }
  | { kind: 'rule' };

const FENCE = /^ {0,3}(```|~~~)\s*([\w+#.-]*)\s*$/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^ {0,3}([-*_])(\s*\1){2,}\s*$/;
const ITEM = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/;
const QUOTE = /^ {0,3}>\s?(.*)$/;
const ROW = /^\s*\|.*\|\s*$/;
const DIVIDER = /^\s*\|?(\s*:?-{2,}:?\s*\|)+\s*:?-*:?\s*\|?\s*$/;

export function parseMarkdown(source: string): Block[] {
  return readMarkdown(source).map(piece => piece.block);
}

// The same blocks, each with the Markdown it was written as, for dog-earing.
export function readMarkdown(source: string): { block: Block; source: string }[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const pieces: { block: Block; source: string }[] = [];
  let para: string[] = [];
  let paraFrom = 0;
  const flush = () => {
    if (para.length) pieces.push({ block: { kind: 'paragraph', spans: parseInline(para.join(' ')) },
      source: lines.slice(paraFrom, paraFrom + para.length).join('\n') });
    para = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const from = i;
    const add = (block: Block) => pieces.push({ block, source: lines.slice(from, i + 1).join('\n') });
    const line = lines[i]!;
    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const body: string[] = [];
      while (++i < lines.length && !lines[i]!.trimStart().startsWith(fence[1]!)) body.push(lines[i]!);
      const [path, note, separator, ...quoted] = fence[2] === 'explain' ? body : [];
      if (i < lines.length && path?.trim() && note?.trim() && separator === '' && quoted.some(line => line.trim())) {
        add({ kind: 'excerpt', path, note, text: quoted.join('\n') });
      } else {
        add({ kind: 'code', lang: fence[2] ?? '', text: body.join('\n') });
      }
      continue;
    }
    if (!line.trim()) { flush(); continue; }
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      add({ kind: 'heading', level: heading[1]!.length, spans: parseInline(heading[2]!) });
      continue;
    }
    if (RULE.test(line)) { flush(); add({ kind: 'rule' }); continue; }
    if (ROW.test(line) && i + 1 < lines.length && DIVIDER.test(lines[i + 1]!)) {
      flush();
      const head = cells(line);
      const rows: string[][] = [];
      i++;
      while (i + 1 < lines.length && ROW.test(lines[i + 1]!)) rows.push(cells(lines[++i]!));
      add({ kind: 'table', head, rows });
      continue;
    }
    if (ITEM.test(line)) {
      flush();
      const items: Item[] = [];
      while (i < lines.length) {
        const item = ITEM.exec(lines[i]!);
        if (item) {
          items.push({ depth: Math.floor(item[1]!.replace(/\t/g, '    ').length / 2), marker: item[2]!, spans: parseInline(item[3]!) });
        } else if (lines[i]!.trim() && /^\s+/.test(lines[i]!) && items.length) {
          // An indented line continues the item above it.
          const last = items[items.length - 1]!;
          last.spans = [...last.spans, { text: ' ' }, ...parseInline(lines[i]!.trim())];
        } else break;
        i++;
      }
      i--;
      add({ kind: 'list', items });
      continue;
    }
    const quote = QUOTE.exec(line);
    if (quote) {
      flush();
      const body = [quote[1]!];
      while (i + 1 < lines.length && QUOTE.test(lines[i + 1]!)) body.push(QUOTE.exec(lines[++i]!)![1]!);
      add({ kind: 'quote', spans: parseInline(body.join(' ')) });
      continue;
    }
    if (!para.length) paraFrom = i;
    para.push(line.trim());
  }
  flush();
  return pieces;
}

function cells(line: string) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim());
}

// Bold, italic, strikethrough, inline code and links, bare web addresses included. Nesting works, e.g. **bold _and italic_**.
const INLINE = /(`+)([\s\S]+?)\1|\*\*([\s\S]+?)\*\*|__([\s\S]+?)__|~~([\s\S]+?)~~|\*(?!\s)([\s\S]+?)\*|(?<![\w])_(?!\s)([\s\S]+?)_(?![\w])|\[([^\]]+)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)|<(https?:\/\/[^\s<>]+)>|(https?:\/\/[^\s<>`]+)/;

// The end of a sentence isn't part of an address, and nor is a bracket it didn't open.
function webAddress(found: string) {
  let url = found;
  for (;;) {
    const last = url.at(-1)!;
    const open = last === ')' ? '(' : last === ']' ? '[' : '';
    if (open ? url.split(open).length < url.split(last).length : /[.,;:!?'"*_~|’”]/.test(last)) url = url.slice(0, -1);
    else return url;
  }
}

export function parseInline(text: string, style: Omit<Span, 'text'> = {}): Span[] {
  const spans: Span[] = [];
  let rest = text;
  while (rest) {
    const m = INLINE.exec(rest);
    // An address inside a link's own text stays part of that link.
    if (!m || (style.href && (m[10] ?? m[11]))) { spans.push({ ...style, text: rest }); break; }
    if (m.index) spans.push({ ...style, text: rest.slice(0, m.index) });
    if (m[1]) spans.push({ ...style, code: true, text: m[2]!.trim() || m[2]! });
    else if (m[3] ?? m[4]) spans.push(...parseInline((m[3] ?? m[4])!, { ...style, bold: true }));
    else if (m[5]) spans.push(...parseInline(m[5], { ...style, strike: true }));
    else if (m[6] ?? m[7]) spans.push(...parseInline((m[6] ?? m[7])!, { ...style, italic: true }));
    else if (m[8]) spans.push(...parseInline(m[8], { ...style, href: m[9]! }));
    else {
      const url = m[10] ?? webAddress(m[11]!);
      spans.push({ ...style, text: url, href: url });
      if (m[11]) { rest = rest.slice(m.index + url.length); continue; }
    }
    rest = rest.slice(m.index + m[0].length);
  }
  return spans;
}

// Pads table cells so columns line up in a fixed-width font.
export function tableLines(head: string[], rows: string[][]) {
  const plain = (cell: string) => parseInline(cell).map(span => span.text).join('');
  const all = [head, ...rows].map(row => row.map(plain));
  const columns = Math.max(...all.map(row => row.length));
  const widths = Array.from({ length: columns }, (_, c) => Math.max(...all.map(row => [...(row[c] ?? '')].length)));
  const pad = (cell: string, w: number) => cell + ' '.repeat(Math.max(0, w - [...cell].length));
  const line = (row: string[]) => widths.map((w, c) => pad(row[c] ?? '', w)).join('  ').trimEnd();
  return { head: line(all[0]!), rule: widths.map(w => '─'.repeat(w)).join('  '), rows: all.slice(1).map(line) };
}
