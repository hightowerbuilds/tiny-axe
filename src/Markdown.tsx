import React, { useMemo, useRef } from 'react';
import { Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Axe from './Axe';
import { chromeUrl } from './links';
import { parseInline, readMarkdown, tableLines, type Block, type Span } from './parseMarkdown';
import { Button, CopyButton } from './Term';
import { colors as c, fonts as f, type Feedback } from './theme';

// Links open in Chrome on the iPhone, or in the default browser when Chrome isn't installed.
async function openLink(url: string) {
  try {
    await Linking.openURL(Platform.OS === 'ios' ? chromeUrl(url) : url);
  } catch {
    await Linking.openURL(url).catch(() => undefined);
  }
}

export type Box = React.ComponentRef<typeof View>;
type Props = {
  text: string;
  sourceLines?: Record<string, number>;
  onAsk?: (excerpt: string) => void;
  feedback?: (kind: Feedback) => void;
  // With onAxe, each piece has an axe beside it; saved says which ones are dog-eared.
  onAxe?: (source: string) => void;
  saved?: Set<string>;
  // The piece to scroll to, and where it turned out to be.
  find?: string;
  onFound?: (piece: Box) => void;
  // flush: no margin on the left.
  flush?: boolean;
};

// Draws an agent's Markdown reply in the app's terminal style.
export default function Markdown({ text, sourceLines, onAsk, feedback, onAxe, saved, find, onFound, flush }: Props) {
  const pieces = useMemo(() => readMarkdown(text), [text]);
  const found = useRef<Box>(null);
  const target = find ? pieces.findIndex(p => p.source === find) : -1;
  return (
    <View style={[s.body, flush && { paddingLeft: 0 }]}>
      {pieces.map(({ block, source }, i) => {
        const on = !!saved?.has(source);
        const name = source.replace(/\s+/g, ' ').slice(0, 40);
        return <View key={i} style={on && s.saved} ref={i === target ? found : undefined}
          onLayout={i === target ? () => { if (found.current) onFound?.(found.current); } : undefined}>
          {onAxe && block.kind !== 'rule' && <Pressable accessibilityRole="button" accessibilityState={{ selected: on }}
            accessibilityLabel={(on ? 'Remove dog ear: ' : 'Dog-ear: ') + name} onPress={() => onAxe(source)}
            hitSlop={{ left: 15, right: 3, top: 5, bottom: 5 }} style={({ pressed }) => [s.axe, pressed && { opacity: 0.5 }]}>
            <Axe on={on} />
          </Pressable>}
          {block.kind === 'excerpt'
            ? <Excerpt block={block} first={sourceLines?.[source]} onAsk={onAsk} feedback={feedback} />
            : <Piece block={block} feedback={feedback} />}
        </View>;
      })}
    </View>
  );
}

function Excerpt({ block, first, onAsk, feedback }: {
  block: Extract<Block, { kind: 'excerpt' }>; first?: number; onAsk?: Props['onAsk']; feedback?: Props['feedback'];
}) {
  const lines = block.text.split('\n');
  const last = first && first + lines.length - 1;
  const location = first ? `${block.path}:${first}${last === first ? '' : '–' + last}` : block.path;
  return <View style={s.excerpt}>
    <View style={s.codeHead}>
      <Text selectable style={[s.path, s.flex]}>{location}</Text>
      <CopyButton text={block.text} name={'Copy code from ' + block.path} onCopy={() => feedback?.('press')} />
    </View>
    <Text style={s.caption}>{first ? 'Matched in project at reply time' : 'Agent excerpt · location unverified'}</Text>
    <ScrollView horizontal style={s.highlight}>
      <Text selectable style={s.codeText}>{block.text}</Text>
    </ScrollView>
    <Text selectable style={s.text}><Inline spans={parseInline(block.note)} /></Text>
    {onAsk && <Button label="ask about these lines" accessibilityLabel="Ask about these lines" style={s.ask}
      onPress={() => onAsk(`About ${location} in your reply:\n\n${block.text}\n\n`)} />}
  </View>;
}

function Piece({ block, feedback }: { block: Exclude<Block, { kind: 'excerpt' }>; feedback?: (kind: Feedback) => void }) {
  switch (block.kind) {
    case 'heading':
      return <Text selectable accessibilityRole="header"
        style={[s.heading, block.level === 1 ? s.h1 : block.level === 2 ? s.h2 : s.h3]}>
        <Inline spans={block.spans} />
      </Text>;
    case 'paragraph':
      return <Text selectable style={s.text}><Inline spans={block.spans} /></Text>;
    case 'list':
      return <View style={s.list}>
        {block.items.map((item, j) => <View key={j} style={[s.item, { paddingLeft: item.depth * 16 }]}>
          <Text style={[s.text, s.marker]}>{/\d/.test(item.marker) ? item.marker.replace(')', '.') : item.depth ? '◦' : '•'}</Text>
          <Text selectable style={[s.text, s.flex]}><Inline spans={item.spans} /></Text>
        </View>)}
      </View>;
    case 'code': {
      // A block labelled "copy" is ordinary text to copy, so it wraps instead of scrolling.
      const plain = block.lang === 'copy';
      return <View style={s.code}>
        <View style={s.codeHead}>
          <Text style={s.lang}>{plain ? '' : block.lang}</Text>
          <CopyButton text={block.text} name={'Copy: ' + block.text.replace(/\s+/g, ' ').slice(0, 40)}
            onCopy={() => feedback?.('press')} />
        </View>
        {plain ? <Text selectable style={s.codeText}>{block.text}</Text>
        : <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <Text selectable style={s.codeText}>{block.text}</Text>
          </ScrollView>}
      </View>;
    }
    case 'quote':
      return <View style={s.quote}><Text selectable style={[s.text, s.quoteText]}><Inline spans={block.spans} /></Text></View>;
    case 'table': {
      const t = tableLines(block.head, block.rows);
      return <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.table}>
        <Text selectable style={s.tableText}>
          <Text style={s.tableHead}>{t.head}</Text>{'\n'}
          <Text style={{ color: c.faint }}>{t.rule}</Text>{'\n'}
          {t.rows.join('\n')}
        </Text>
      </ScrollView>;
    }
    case 'rule':
      return <View style={s.rule} />;
  }
}

function Inline({ spans }: { spans: Span[] }) {
  return <>{spans.map((span, i) => {
    const style = [
      span.bold && s.bold, span.italic && s.italic, span.strike && s.strike,
      span.code && s.inlineCode, span.href && s.link,
    ];
    return <Text key={i} style={style}
      onPress={span.href ? () => void openLink(span.href!) : undefined}
      accessibilityRole={span.href ? 'link' : undefined}>{span.text}</Text>;
  })}</>;
}

const s = StyleSheet.create({
  body: { gap: 10, paddingLeft: 17 },
  flex: { flex: 1 },
  axe: { position: 'absolute', left: -18, top: 0, bottom: 0, width: 15, paddingTop: 4 },
  saved: { backgroundColor: c.panel, borderRadius: 4 },
  text: { fontFamily: f.regular, fontSize: 14, lineHeight: 22, color: c.soft },
  heading: { fontFamily: f.strong, color: c.text, marginTop: 4 },
  h1: { fontSize: 17, lineHeight: 25 },
  h2: { fontSize: 15.5, lineHeight: 23 },
  h3: { fontSize: 14, lineHeight: 22, color: c.accent },
  bold: { fontFamily: f.strong, color: c.text },
  italic: { fontStyle: 'italic' },
  strike: { textDecorationLine: 'line-through', color: c.muted },
  inlineCode: { fontFamily: f.medium, color: c.amber, backgroundColor: c.raised },
  link: { color: c.blue, textDecorationLine: 'underline' },
  list: { gap: 4 },
  item: { flexDirection: 'row', gap: 8 },
  marker: { color: c.accent, minWidth: 12 },
  code: { backgroundColor: c.frame, borderColor: c.line, borderWidth: 1, borderRadius: 6, paddingHorizontal: 12, paddingVertical: 10 },
  excerpt: { borderColor: c.line, borderWidth: 1, borderRadius: 6, padding: 12, gap: 6, backgroundColor: c.panel },
  path: { fontFamily: f.medium, fontSize: 12, color: c.text },
  caption: { fontFamily: f.regular, fontSize: 11, color: c.muted },
  highlight: { backgroundColor: c.frame, borderLeftWidth: 3, borderLeftColor: c.accent, padding: 8 },
  ask: { alignSelf: 'flex-start', marginTop: 4 },
  codeHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
  lang: { fontFamily: f.medium, fontSize: 12, color: c.muted },
  codeText: { fontFamily: f.regular, fontSize: 12.5, lineHeight: 19, color: c.text },
  quote: { borderLeftWidth: 2, borderLeftColor: c.line, paddingLeft: 10 },
  quoteText: { color: c.muted },
  table: { backgroundColor: c.frame, borderRadius: 6, paddingHorizontal: 12, paddingVertical: 10 },
  tableText: { fontFamily: f.regular, fontSize: 12.5, lineHeight: 19, color: c.soft },
  tableHead: { fontFamily: f.strong, color: c.text },
  rule: { height: 1, backgroundColor: c.line, marginVertical: 4 },
});
