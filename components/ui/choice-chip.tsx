import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import type { ReactNode } from 'react';
import { HapticPressable } from '@/components/ui/haptic-pressable';
import { ReedText } from '@/components/ui/reed-text';
import { getTapScaleStyle } from '@/design/motion';
import { useReedTheme } from '@/design/provider';
import { reedRadii } from '@/design/system';

/** One of a few answers laid out in a wrapping row. */
export function ChoiceChip({ active, label, onPress }: { active: boolean; label: string; onPress: () => void }) {
  const { theme } = useReedTheme();
  return (
    <HapticPressable
      feedback={!active}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      style={({ pressed }) => [
        styles.chip,
        { backgroundColor: active ? theme.colors.accentSoft : theme.colors.surfaceRaised },
        getTapScaleStyle(pressed),
      ]}
    >
      <ReedText ellipsizeMode="tail" numberOfLines={1} style={styles.label} tone={active ? 'accent' : 'secondary'} variant="bodyStrong">
        {label}
      </ReedText>
    </HapticPressable>
  );
}

export function ChoiceChips({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.wrap, style]}>{children}</View>;
}

const styles = StyleSheet.create({
  chip: {
    alignItems: 'center',
    borderRadius: reedRadii.pill,
    justifyContent: 'center',
    maxWidth: '100%',
    minHeight: 40,
    minWidth: 0,
    paddingHorizontal: 16,
  },
  label: { maxWidth: '100%', minWidth: 0, textAlign: 'center' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
