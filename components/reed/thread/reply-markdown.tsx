import { useMemo } from 'react';
import { Linking, Platform, View } from 'react-native';
import { EnrichedMarkdownText, type MarkdownStyle } from 'react-native-enriched-markdown';
import { ReedText } from '@/components/ui/reed-text';
import { useReedTheme } from '@/design/provider';
import { reedFonts, type ReedTheme } from '@/design/system';
import { useUserOperation } from '@/lib/use-user-operation';

// Keep the coach's existing voice and spacing while the library owns Markdown parsing.
function replyStyle({ colors, radii, spacing, typography }: ReedTheme): MarkdownStyle {
  const text = {
    ...typography.voice,
    fontWeight: 'normal',
    color: colors.inkSecondary,
    marginTop: 0,
    marginBottom: spacing.sm,
  };
  const heading = { ...text, fontFamily: reedFonts.semibold, color: colors.ink };
  return {
    paragraph: text,
    h1: heading, h2: heading, h3: heading, h4: heading, h5: heading, h6: heading,
    strong: { fontFamily: reedFonts.semibold, fontWeight: 'normal', color: colors.ink },
    em: { fontFamily: reedFonts.regular, color: colors.inkSecondary },
    link: { color: colors.accentInk, underline: true },
    list: {
      ...text,
      bulletColor: colors.inkMuted,
      markerColor: colors.inkMuted,
      markerFontWeight: 'normal',
      marginLeft: spacing.md + spacing.xs,
      gapWidth: spacing.xs,
      itemSpacing: spacing.xs,
    },
    blockquote: {
      ...text,
      borderColor: colors.lineStrong,
      borderWidth: 1,
      gapWidth: spacing.sm,
      backgroundColor: colors.canvas,
      padding: 0,
    },
    code: { fontSize: typography.body.fontSize, color: colors.ink, backgroundColor: colors.surfaceRaised },
    codeBlock: {
      ...text,
      color: colors.ink,
      backgroundColor: colors.surface,
      borderColor: colors.lineStrong,
      borderRadius: radii.xs,
      padding: spacing.sm,
    },
    table: {
      ...text,
      headerFontFamily: reedFonts.semibold,
      headerTextColor: colors.ink,
      headerBackgroundColor: colors.surfaceRaised,
      rowEvenBackgroundColor: colors.canvas,
      rowOddBackgroundColor: colors.surface,
      borderColor: colors.lineStrong,
      borderRadius: radii.xs,
      cellPaddingHorizontal: spacing.sm,
      cellPaddingVertical: spacing.xs,
    },
    taskList: {
      checkedColor: colors.accent,
      checkmarkColor: colors.accentText,
      borderColor: colors.inkMuted,
      checkedTextColor: colors.inkSecondary,
    },
    thematicBreak: { color: colors.lineStrong, marginTop: spacing.sm, marginBottom: spacing.sm },
  };
}

export function ReplyMarkdown({ text }: { text: string }) {
  const { theme } = useReedTheme();
  const markdownStyle = useMemo(() => replyStyle(theme), [theme]);
  const { run: openLink, errorMessage } = useUserOperation('reed.reply_link', 'Could not open this link.');

  return (
    <View style={{ minWidth: 0, alignSelf: 'stretch' }}>
      <EnrichedMarkdownText
        markdown={text}
        markdownStyle={markdownStyle}
        flavor="github"
        selectable
        allowFontScaling
        allowTrailingMargin={false}
        enableTaskListItemToggle={false}
        md4cFlags={{ latexMath: false, hardSoftBreaks: true, admonitions: false }}
        containerStyle={{ minWidth: 0, ...(Platform.OS === 'web' ? { overflowWrap: 'anywhere' } : {}) }}
        onLinkPress={({ url }) => {
          // Coach prose may link to sources, but must not launch arbitrary app/command schemes.
          void openLink(() => {
            if (!/^(https?:\/\/|mailto:)/i.test(url)) throw new Error('Unsupported reply link');
            return Linking.openURL(url);
          });
        }}
      />
      {errorMessage ? <ReedText accessibilityRole="alert" tone="danger" variant="caption">{errorMessage}</ReedText> : null}
    </View>
  );
}
