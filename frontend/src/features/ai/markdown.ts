type Block = { kind: 'heading' | 'paragraph' | 'list' | 'quote'; lines: string[] }
  | { kind: 'code'; lines: string[]; language: string };
type Span = { kind: 'plain' | 'strong' | 'emphasis' | 'code'; text: string };

// The model's formatting is parsed into text and styles. No HTML or URLs are interpreted.
export function markdownBlocks(markdown: string): Block[] {
  const blocks: Block[] = [];
  let previous: Block | undefined;
  let fence: string | undefined;
  for (const line of markdown.split(/\r?\n/)) {
    if (fence && previous?.kind === 'code') {
      const marker = line.trim();
      if (marker.startsWith(fence) && [...marker].every((char) => char === fence?.[0])) {
        fence = undefined;
        previous = undefined;
      } else previous.lines.push(line);
      continue;
    }
    const open = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*([\w+-]*)[^\r\n]*$/);
    if (open) {
      fence = open[1];
      previous = { kind: 'code', lines: [], language: open[2] };
      blocks.push(previous);
      continue;
    }
    if (!line.trim()) {
      previous = undefined;
      continue;
    }
    const heading = line.match(/^ {0,3}#{1,6}\s+(.+?)(?:\s+#+)?$/);
    const list = line.match(/^\s*([-*+]|\d{1,9}[.)])[ \t]+(.*)$/);
    const quote = line.match(/^ {0,3}>[ \t]?(.*)$/);
    const kind = heading ? 'heading' : list ? 'list' : quote ? 'quote' : 'paragraph';
    const content = heading?.[1] ?? (list ? `${list[1].length > 1 ? list[1] : '•'} ${list[2]}` : quote?.[1]) ?? line;
    if (previous?.kind === kind && kind !== 'heading') previous.lines.push(content);
    else {
      previous = { kind, lines: [content] };
      blocks.push(previous);
    }
  }
  return blocks;
}

export function markdownInline(line: string): Span[] {
  const parts: Span[] = [];
  let cursor = 0;
  for (const match of line.matchAll(/`([^`\n]+)`|\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\n]+)\*|(?<!\p{L})_([^_\n]+)_(?!\p{L})/gu)) {
    if (match.index > cursor) parts.push({ kind: 'plain', text: line.slice(cursor, match.index) });
    if (match[1]) parts.push({ kind: 'code', text: match[1] });
    else if (match[2] || match[3]) parts.push({ kind: 'strong', text: match[2] || match[3] });
    else parts.push({ kind: 'emphasis', text: match[4] || match[5] });
    cursor = match.index + match[0].length;
  }
  if (cursor < line.length) parts.push({ kind: 'plain', text: line.slice(cursor) });
  return parts;
}
