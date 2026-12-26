import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInline, parseMarkdown, readMarkdown, tableLines } from '../src/parseMarkdown.ts';
import { chromeUrl } from '../src/links.ts';
import { outline } from '../src/outline.ts';

test('inline styles nest and leave plain text alone', () => {
  assert.deepEqual(parseInline('plain'), [{ text: 'plain' }]);
  assert.deepEqual(parseInline('a **bold _both_** `x*y*` ~~gone~~'), [
    { text: 'a ' }, { text: 'bold ', bold: true }, { text: 'both', bold: true, italic: true },
    { text: ' ' }, { text: 'x*y*', code: true }, { text: ' ' }, { text: 'gone', strike: true },
  ]);
  assert.deepEqual(parseInline('see [docs](https://example.com/a) now'), [
    { text: 'see ' }, { text: 'docs', href: 'https://example.com/a' }, { text: ' now' },
  ]);
  // Underscores inside words, a lone star and non-web links stay as written.
  assert.deepEqual(parseInline('snake_case_name and 2 * 3'), [{ text: 'snake_case_name and 2 * 3' }]);
  assert.deepEqual(parseInline('[x](javascript:alert(1))'), [{ text: '[x](javascript:alert(1))' }]);
});

test('blocks: headings, lists, code, quotes, rules and paragraphs', () => {
  const blocks = parseMarkdown([
    '# Plan', '', 'First line', 'same paragraph.', '',
    '- one', '  - nested', '    still nested', '2. two', '',
    '```ts', 'const a = 1;', '', '  indented();', '```',
    '> quoted', '> more', '---', '## End ##',
  ].join('\n'));
  assert.deepEqual(blocks.map(b => b.kind), ['heading', 'paragraph', 'list', 'code', 'quote', 'rule', 'heading']);
  assert.deepEqual(blocks[0], { kind: 'heading', level: 1, spans: [{ text: 'Plan' }] });
  assert.deepEqual(blocks[1], { kind: 'paragraph', spans: [{ text: 'First line same paragraph.' }] });
  const list = blocks[2] as Extract<typeof blocks[number], { kind: 'list' }>;
  assert.deepEqual(list.items.map(i => [i.depth, i.marker]), [[0, '-'], [1, '-'], [0, '2.']]);
  assert.equal(list.items[1]!.spans.map(s => s.text).join(''), 'nested still nested');
  assert.deepEqual(blocks[3], { kind: 'code', lang: 'ts', text: 'const a = 1;\n\n  indented();' });
  assert.deepEqual(blocks[4], { kind: 'quote', spans: [{ text: 'quoted more' }] });
  assert.deepEqual(blocks[6], { kind: 'heading', level: 2, spans: [{ text: 'End' }] });
  // An unclosed fence keeps the rest as code instead of losing it.
  assert.deepEqual(parseMarkdown('```\nhalf'), [{ kind: 'code', lang: '', text: 'half' }]);
});

test('tables line up in columns', () => {
  const [table] = parseMarkdown('| Name | Size |\n|---|:--:|\n| **app** | 12 |\n| bridge | 3 |');
  assert.deepEqual(table, { kind: 'table', head: ['Name', 'Size'], rows: [['**app**', '12'], ['bridge', '3']] });
  const t = table as Extract<typeof table, { kind: 'table' }>;
  assert.deepEqual(tableLines(t.head, t.rows), {
    head: 'Name    Size', rule: '──────  ────', rows: ['app     12', 'bridge  3'],
  });
});

test('bare web addresses become links, without the punctuation around them', () => {
  const links = (text: string) => parseInline(text).filter(s => s.href).map(s => [s.text, s.href]);
  const same = (url: string) => [[url, url]];
  assert.deepEqual(parseInline('See https://example.com/a_b_c?x=1. Then go'), [
    { text: 'See ' }, { text: 'https://example.com/a_b_c?x=1', href: 'https://example.com/a_b_c?x=1' }, { text: '. Then go' },
  ]);
  assert.deepEqual(links('(at https://example.com/x)'), same('https://example.com/x'));
  assert.deepEqual(links('https://en.wikipedia.org/wiki/Axe_(tool)'), same('https://en.wikipedia.org/wiki/Axe_(tool)'));
  assert.deepEqual(links('<https://example.com/y>, **https://example.com/z**'),
    [...same('https://example.com/y'), ...same('https://example.com/z')]);
  assert.deepEqual(links('[tool](https://en.wikipedia.org/wiki/Axe_(tool))'), [['tool', 'https://en.wikipedia.org/wiki/Axe_(tool)']]);
  assert.deepEqual(links('[https://a.example](https://b.example)'), [['https://a.example', 'https://b.example']]);
  assert.deepEqual(links('`https://example.com` and javascript:alert(1)'), []);
});

test('links are handed to Chrome', () => {
  assert.equal(chromeUrl('https://example.com/a?b=http://c'), 'googlechromes://example.com/a?b=http://c');
  assert.equal(chromeUrl('http://192.168.1.2:3000/'), 'googlechrome://192.168.1.2:3000/');
});

test('each piece keeps the Markdown it was written as, which reads back as the same piece', () => {
  const source = '# Plan\n\nFirst **line**\nsame paragraph.\n- one\n  - nested\n\n```copy\nHi there\n```\n> a\n> b\n\n| A | B |\n|---|---|\n| 1 | 2 |\nlast';
  const pieces = readMarkdown(source);
  assert.deepEqual(pieces.map(p => p.source), ['# Plan', 'First **line**\nsame paragraph.', '- one\n  - nested',
    '```copy\nHi there\n```', '> a\n> b', '| A | B |\n|---|---|\n| 1 | 2 |', 'last']);
  for (const p of pieces) assert.deepEqual(parseMarkdown(p.source), [p.block]);
  assert.equal(readMarkdown('```\nhalf')[0]!.source, '```\nhalf');
});

test('dog ears copy as one outline', () => {
  assert.equal(outline([{ kind: 'heading', text: 'To do' }, { kind: 'clip', text: '- one\n- two ' }, { kind: 'clip', text: 'three' }]),
    '## To do\n\n- one\n- two\n\nthree');
});

test('an explanation keeps the exact code and note in a single dog-earable block', () => {
  const block = ['~~~explain', 'src/app.ts', 'Guard the last item.', '', '  if (!items.length) return;', '~~~'].join('\n');
  assert.deepEqual(readMarkdown(block), [{ source: block, block: {
    kind: 'excerpt', path: 'src/app.ts', note: 'Guard the last item.', text: '  if (!items.length) return;',
  } }]);
  for (const incomplete of [block.slice(0, -3), block.replace('\n\n', '\n'), block.replace('Guard the last item.', '')]) {
    assert.equal(parseMarkdown(incomplete)[0]?.kind, 'code');
  }
});
