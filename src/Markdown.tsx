import React, { useMemo } from 'react';
import { Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { parseMarkdown, tableLines, type Span } from './parseMarkdown';
import { colors as c, fonts as f } from './theme';

// Draws an agent's Markdown reply in the app's terminal style.
export default function Markdown({ text }: { text: string }) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  return (
    <View style={s.body}>
      {blocks.map((block, i) => {
        switch (block.kind) {
          case 'heading':
            return <Text key={i} selectable accessibilityRole="header"
              style={[s.heading, block.level === 1 ? s.h1 : block.level === 2 ? s.h2 : s.h3]}>
              <Inline spans={block.spans} />
            </Text>;
          case 'paragraph':
            return <Text key={i} selectable style={s.text}><Inline spans={block.spans} /></Text>;
          case 'list':
            return <View key={i} style={s.list}>
              {block.items.map((item, j) => <View key={j} style={[s.item, { paddingLeft: item.depth * 16 }]}>
                <Text style={[s.text, s.marker]}>{/\d/.test(item.marker) ? item.marker.replace(')', '.') : item.depth ? '◦' : '•'}</Text>
                <Text selectable style={[s.text, s.flex]}><Inline spans={item.spans} /></Text>
              </View>)}
            </View>;
          case 'code':
            return <View key={i} style={s.code}>
              {!!block.lang && <Text style={s.lang}>{block.lang}</Text>}
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <Text selectable style={s.codeText}>{block.text}</Text>
              </ScrollView>
            </View>;
          case 'quote':
            return <View key={i} style={s.quote}><Text selectable style={[s.text, s.quoteText]}><Inline spans={block.spans} /></Text></View>;
          case 'table': {
            const t = tableLines(block.head, block.rows);
            return <ScrollView key={i} horizontal showsHorizontalScrollIndicator={false} style={s.table}>
              <Text selectable style={s.tableText}>
                <Text style={s.tableHead}>{t.head}</Text>{'\n'}
                <Text style={{ color: c.faint }}>{t.rule}</Text>{'\n'}
                {t.rows.join('\n')}
              </Text>
            </ScrollView>;
          }
          case 'rule':
            return <View key={i} style={s.rule} />;
        }
      })}
    </View>
  );
}

function Inline({ spans }: { spans: Span[] }) {
  return <>{spans.map((span, i) => {
    const style = [
      span.bold && s.bold, span.italic && s.italic, span.strike && s.strike,
      span.code && s.inlineCode, span.href && s.link,
    ];
    return <Text key={i} style={style}
      onPress={span.href ? () => void Linking.openURL(span.href!) : undefined}
      accessibilityRole={span.href ? 'link' : undefined}>{span.text}</Text>;
  })}</>;
}

const s = StyleSheet.create({
  body: { gap: 10, paddingLeft: 17 },
  flex: { flex: 1 },
  text: { fontFamily: f.regular, fontSize: 14, lineHeight: 22, color: c.soft },
  heading: { fontFamily: f.strong, color: c.text, marginTop: 4 },
  h1: { fontSize: 17, lineHeight: 25 },
  h2: { fontSize: 15.5, lineHeight: 23 },
  h3: { fontSize: 14, lineHeight: 22, color: c.orange },
  bold: { fontFamily: f.strong, color: c.text },
  italic: { fontStyle: 'italic' },
  strike: { textDecorationLine: 'line-through', color: c.muted },
  inlineCode: { fontFamily: f.medium, color: c.amber, backgroundColor: c.raised },
  link: { color: c.blue, textDecorationLine: 'underline' },
  list: { gap: 4 },
  item: { flexDirection: 'row', gap: 8 },
  marker: { color: c.orange, minWidth: 12 },
  code: { backgroundColor: c.frame, borderColor: c.line, borderWidth: 1, borderRadius: 6, paddingHorizontal: 12, paddingVertical: 10 },
  lang: { fontFamily: f.medium, fontSize: 10.5, color: c.faint, marginBottom: 6 },
  codeText: { fontFamily: f.regular, fontSize: 12.5, lineHeight: 19, color: c.text },
  quote: { borderLeftWidth: 2, borderLeftColor: c.line, paddingLeft: 10 },
  quoteText: { color: c.muted },
  table: { backgroundColor: c.frame, borderRadius: 6, paddingHorizontal: 12, paddingVertical: 10 },
  tableText: { fontFamily: f.regular, fontSize: 12.5, lineHeight: 19, color: c.soft },
  tableHead: { fontFamily: f.strong, color: c.text },
  rule: { height: 1, backgroundColor: c.line, marginVertical: 4 },
});
