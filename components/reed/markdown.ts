// Reed writes plain text with a little markdown: **bold**, *italics*, bullet and numbered lists,
// short headings. This parses that subset; anything else (tables, links, code fences) stays the
// text it is. No React here, so it can be tested and reused.

export type Inline = { text: string; bold?: boolean; italic?: boolean };
export type MarkdownBlock =
  | { kind: 'paragraph'; inline: Inline[] }
  | { kind: 'heading'; inline: Inline[] }
  | { kind: 'list'; ordered: boolean; items: Inline[][] };

const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBERED = /^\s*(\d+)[.)]\s+(.*)$/;
const HEADING = /^\s*#{1,4}\s+(.*)$/;

export function parseMarkdown(text: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ kind: 'paragraph', inline: parseInline(paragraph.join('\n')) });
    paragraph = [];
  };
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const bullet = BULLET.exec(line);
    const numbered = NUMBERED.exec(line);
    const heading = HEADING.exec(line);
    if (!line.trim()) { flush(); continue; }
    if (heading) { flush(); blocks.push({ kind: 'heading', inline: parseInline(heading[1]) }); continue; }
    if (bullet || numbered) {
      flush();
      const ordered = Boolean(numbered);
      const item = parseInline((numbered ? numbered[2] : bullet![1]).trim());
      const last = blocks.at(-1);
      if (last?.kind === 'list' && last.ordered === ordered) last.items.push(item);
      else blocks.push({ kind: 'list', ordered, items: [item] });
      continue;
    }
    // A line right after a list item, indented, continues it.
    const last = blocks.at(-1);
    if (!paragraph.length && last?.kind === 'list' && /^\s{2,}\S/.test(line)) {
      last.items[last.items.length - 1].push({ text: ` ${line.trim()}` });
      continue;
    }
    paragraph.push(line);
  }
  flush();
  return blocks;
}

export function parseInline(text: string): Inline[] {
  const parts: Inline[] = [];
  const pattern = /\*\*([^*\n]+?)\*\*|__([^_\n]+?)__|\*([^*\n]+?)\*|(?<![\w])_([^_\n]+?)_(?![\w])|`([^`\n]+?)`/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > last) parts.push({ text: text.slice(last, match.index) });
    if (match[1] ?? match[2]) parts.push({ text: (match[1] ?? match[2])!, bold: true });
    else if (match[3] ?? match[4]) parts.push({ text: (match[3] ?? match[4])!, italic: true });
    else parts.push({ text: match[5] });
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

/** The plain words, for previews and accessibility. */
export function markdownToPlain(text: string) {
  return parseMarkdown(text).map(block => block.kind === 'list'
    ? block.items.map(item => item.map(part => part.text).join('')).join('\n')
    : block.inline.map(part => part.text).join('')).join('\n\n');
}

/**
 * The first blocks of a message up to roughly `limit` characters, for places with little room.
 * `cut` says whether anything was left out.
 */
export function previewBlocks(text: string, limit: number): { blocks: MarkdownBlock[]; cut: boolean } {
  const all = parseMarkdown(text);
  const blocks: MarkdownBlock[] = [];
  let used = 0;
  for (const block of all) {
    const size = block.kind === 'list' ? block.items.reduce((total, item) => total + length(item), 0) : length(block.inline);
    if (blocks.length && used + size > limit) return { blocks, cut: true };
    blocks.push(block);
    used += size;
    if (used > limit) return { blocks, cut: blocks.length < all.length };
  }
  return { blocks, cut: false };
}

const length = (inline: Inline[]) => inline.reduce((total, part) => total + part.text.length, 0);

