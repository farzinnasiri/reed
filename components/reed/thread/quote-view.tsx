import { View } from 'react-native';
import { ReedText } from '@/components/ui/reed-text';
import { useReedTheme } from '@/design/provider';
import type { Quote } from '@/domains/reed/quote';

/** The message a reply answers, above it: a rule, whose it was, and its first lines. */
export function QuoteView({ quote, lines = 2 }: { quote: Pick<Quote, 'role' | 'excerpt'>; lines?: number }) {
  const { theme } = useReedTheme();
  return (
    <View
      accessibilityLabel={`Replying to ${quote.role === 'assistant' ? 'Reed' : 'yourself'}: ${quote.excerpt}`}
      style={{ flexDirection: 'row', gap: theme.spacing.xs, minWidth: 0 }}
    >
      <View style={{ width: 2, borderRadius: 1, backgroundColor: theme.colors.accent }} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <ReedText tone="accent" variant="caption">{quote.role === 'assistant' ? 'Reed' : 'You'}</ReedText>
        <ReedText numberOfLines={lines} tone="muted" variant="caption">{quote.excerpt}</ReedText>
      </View>
    </View>
  );
}
