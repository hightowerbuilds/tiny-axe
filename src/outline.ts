// Dog ears as one Markdown document, headings included, for "copy all".
export function outline(items: { kind: 'clip' | 'heading'; text: string }[]) {
  return items.map(x => x.kind === 'heading' ? '## ' + x.text : x.text.trim()).join('\n\n');
}
