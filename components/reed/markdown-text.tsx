import { StyleSheet, View, type TextStyle } from 'react-native';
import { ReedText } from '@/components/ui/reed-text';
import { useReedTheme } from '@/design/provider';
import { reedFonts } from '@/design/system';
import { parseMarkdown, type Inline, type MarkdownBlock } from './markdown';

export { markdownToPlain, previewBlocks, type MarkdownBlock } from './markdown';

// Renders the markdown subset Reed writes (see ./markdown) with the app's own text styles.

type Props = {
  text?: string;
  blocks?: MarkdownBlock[];
  align?: 'left' | 'center';
  variant?: 'voice' | 'body';
  tone?: 'default' | 'secondary';
  selectable?: boolean;
};

export function MarkdownText({ text = '', blocks, align = 'left', variant = 'voice', tone = 'secondary', selectable }: Props) {
  const { theme } = useReedTheme();
  const parsed = blocks ?? parseMarkdown(text);
  const centered: TextStyle | undefined = align === 'center' ? styles.centered : undefined;
  const runs = (inline: Inline[]) => inline.map((part, index) => part.bold
    ? <ReedText key={index} tone="default" variant={variant} style={{ fontFamily: reedFonts.semibold }}>{part.text}</ReedText>
    : part.italic ? <ReedText key={index} tone={tone} variant={variant} style={styles.italic}>{part.text}</ReedText>
    : part.text);
  return (
    <View style={{ gap: theme.spacing.sm }}>
      {parsed.map((block, index) => {
        if (block.kind === 'heading') {
          return <ReedText key={index} selectable={selectable} style={[centered, { fontFamily: reedFonts.semibold }]} tone="default" variant={variant}>{runs(block.inline)}</ReedText>;
        }
        if (block.kind === 'paragraph') {
          return <ReedText key={index} selectable={selectable} style={centered} tone={tone} variant={variant}>{runs(block.inline)}</ReedText>;
        }
        return (
          <View key={index} style={[styles.list, align === 'center' && styles.listCentered, { gap: theme.spacing.xs }]}>
            {block.items.map((item, itemIndex) => (
              <View key={itemIndex} style={styles.item}>
                <ReedText style={styles.marker} tone="muted" variant={variant}>{block.ordered ? `${itemIndex + 1}.` : '•'}</ReedText>
                <ReedText selectable={selectable} style={styles.itemText} tone={tone} variant={variant}>{runs(item)}</ReedText>
              </View>
            ))}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  centered: { textAlign: 'center' },
  italic: { fontStyle: 'italic' },
  list: { alignSelf: 'stretch' },
  listCentered: { alignSelf: 'center', maxWidth: 520 },
  item: { flexDirection: 'row', gap: 8 },
  marker: { minWidth: 16 },
  itemText: { flex: 1 },
});
