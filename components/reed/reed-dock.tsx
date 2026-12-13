import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { LiveDot } from '@/components/ui/live-dot';
import { ReedText } from '@/components/ui/reed-text';
import { getTapScaleStyle } from '@/design/motion';
import { useReedTheme } from '@/design/provider';
import { reedComposerMetrics as metrics, withColorAlpha } from '@/design/system';
import type { ComposerLayoutMode } from './composer-layout';
import { styles } from './reed.styles';

const REED_DOCK_FADE_HEIGHT = 24;

/** The keyboard's shared position carries the entire dock, including its clearance. */
export function ReedDock({ keyboardLift, bottomPadding, children, mode, hasOpenSession, onHeightChange, onOpenSession }: {
  keyboardLift: SharedValue<number>;
  bottomPadding: number;
  children: ReactNode;
  mode: ComposerLayoutMode;
  hasOpenSession: boolean;
  onHeightChange: (height: number) => void;
  onOpenSession: () => void;
}) {
  const { theme } = useReedTheme();
  const canvas = String(theme.colors.canvas);
  const keyboardStyle = useAnimatedStyle(() => ({ transform: [{ translateY: -keyboardLift.get() }] }));
  return (
    <Animated.View
      onLayout={event => onHeightChange(Math.round(event.nativeEvent.layout.height))}
      style={[styles.dock, { backgroundColor: canvas, bottom: 0, paddingBottom: bottomPadding }, keyboardStyle]}
    >
      <LinearGradient colors={[withColorAlpha(canvas, 0), canvas]} style={[styles.dockFade, { height: REED_DOCK_FADE_HEIGHT, top: -REED_DOCK_FADE_HEIGHT }]} />
      <View style={[styles.dockRow, styles.column, { gap: 0, paddingHorizontal: theme.spacing.chromeGutter }]}>
        <SessionButton focused={mode === 'editing' || mode === 'recording'} hasOpenSession={hasOpenSession} onPress={onOpenSession} />
        <View style={styles.dockComposer}>{children}</View>
      </View>
    </Animated.View>
  );
}

function SessionButton({ focused, hasOpenSession, onPress }: { focused: boolean; hasOpenSession: boolean; onPress: () => void }) {
  const { theme } = useReedTheme();
  const width = hasOpenSession ? metrics.sessionLive : metrics.sessionRest;
  // One width change, never a tween through intermediate wrapping widths.
  const frameStyle = { width: focused ? 0 : width + theme.spacing.xs, height: metrics.sessionRest, opacity: focused ? 0 : 1 };
  return (
    <Animated.View
      aria-hidden={focused}
      importantForAccessibility={focused ? 'no-hide-descendants' : 'auto'}
      style={[{ overflow: 'hidden', pointerEvents: focused ? 'none' : 'auto' }, frameStyle]}
    >
      <Pressable
        accessibilityHint="Opens workout and session options."
        accessibilityLabel={hasOpenSession ? 'Workout options, resume available' : 'Workout options'}
        accessibilityRole="button"
        disabled={focused}
        hitSlop={4}
        onPress={onPress}
        style={({ pressed }) => [{ alignItems: 'center', width, height: metrics.sessionRest, borderRadius: theme.radii.pill,
          backgroundColor: hasOpenSession ? theme.colors.accent : theme.colors.surface, flexDirection: 'row', gap: theme.spacing.xs, justifyContent: 'center' }, getTapScaleStyle(pressed)]}
      >
        {hasOpenSession ? <><LiveDot color={theme.colors.accentText} /><ReedText style={{ color: theme.colors.accentText }} variant="bodyStrong">Resume</ReedText></> : (
          <Ionicons color={String(theme.colors.inkSecondary)} name="barbell" size={24} />
        )}
      </Pressable>
    </Animated.View>
  );
}
