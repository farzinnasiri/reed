import Ionicons from '@expo/vector-icons/Ionicons';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GlassSurface } from '@/components/ui/glass-surface';
import { ReedText } from '@/components/ui/reed-text';
import { useReedTheme } from '@/design/provider';
import { reedSheetMetrics } from '@/design/system';
import { getDisabledOpacity, usePressAnimation } from '@/design/use-press-animation';

type ReedSheetHeaderProps = {
  title: ReactNode;
  /** One line under the title: what this sheet is about or what will happen. */
  subtitle?: ReactNode;
  /** `title` for a sheet's own name; `headline` for a step inside it (Filters, a profile section). */
  titleVariant?: 'title' | 'headline';
  /** A back control before the title. */
  leading?: ReactNode;
  /** Actions after the title; the close button goes last. */
  trailing?: ReactNode;
  /**
   * Pad to the sheet gutter. A content-sized sheet already pads its content; a fixed-height sheet
   * (`heightFraction`) lays out edge to edge, so its header asks for the gutter here.
   */
  inset?: boolean;
  style?: StyleProp<ViewStyle>;
};

/**
 * The top row every sheet shares: optional back, the title (and a subtitle), then its actions and
 * close. It fixes the rhythm under the grabber so sheets line up; what sits below it is the sheet's own.
 */
export function ReedSheetHeader({ inset = false, leading, style, subtitle, title, titleVariant = 'title', trailing }: ReedSheetHeaderProps) {
  const { theme } = useReedTheme();
  return (
    <View
      style={[
        styles.row,
        { gap: theme.spacing.xs, paddingBottom: theme.spacing.xs, paddingHorizontal: inset ? theme.spacing.gutter : 0 },
        style,
      ]}
    >
      {leading}
      <View style={[styles.titles, { gap: theme.spacing.xxs }]}>
        {typeof title === 'string' ? <ReedText accessibilityRole="header" numberOfLines={2} variant={titleVariant}>{title}</ReedText> : title}
        {typeof subtitle === 'string' ? <ReedText tone="secondary">{subtitle}</ReedText> : subtitle}
      </View>
      {trailing}
    </View>
  );
}

/**
 * The sheet's close control: a small glass circle (solid on Android and web) inside a 44px target.
 * Floating chrome, so it is the one place a sheet carries glass; the sheet body stays solid.
 */
export function ReedSheetCloseButton({ accessibilityLabel, disabled, onPress }: { accessibilityLabel: string; disabled?: boolean; onPress: () => void }) {
  const { theme } = useReedTheme();
  const { animatedStyle, onPressIn, onPressOut } = usePressAnimation();
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      onPressIn={onPressIn}
      onPressOut={onPressOut}
      style={styles.hit}
    >
      <Animated.View style={[animatedStyle, { opacity: getDisabledOpacity(disabled) }]}>
        <GlassSurface style={styles.close}>
          <Ionicons color={String(theme.colors.inkSecondary)} name="close" size={reedSheetMetrics.closeIcon} />
        </GlassSurface>
      </Animated.View>
    </Pressable>
  );
}

/**
 * Bottom padding under a sheet's last row or footer: the safe area plus one `md` step. A content-sized
 * sheet gets it from `ReedSheet`; a fixed-height sheet puts it under its own footer.
 */
export function useSheetFooterInset() {
  const insets = useSafeAreaInsets();
  const { theme } = useReedTheme();
  return insets.bottom + theme.spacing.md;
}

const styles = StyleSheet.create({
  row: { alignItems: 'flex-start', flexDirection: 'row', minHeight: reedSheetMetrics.headerMinHeight },
  titles: { flex: 1, minWidth: 0, paddingTop: 6 },
  hit: { alignItems: 'center', height: reedSheetMetrics.hit, justifyContent: 'center', width: reedSheetMetrics.hit },
  close: { alignItems: 'center', height: reedSheetMetrics.close, justifyContent: 'center', width: reedSheetMetrics.close },
});
