import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInline, parseMarkdown, tableLines } from '../src/parseMarkdown.ts';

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
