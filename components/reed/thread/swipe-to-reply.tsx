import { useMemo, type ReactNode } from 'react';
import { View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { interpolate, runOnJS, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import Ionicons from '@expo/vector-icons/Ionicons';
import { reedMotion, reedSprings } from '@/design/motion';
import { useReedTheme } from '@/design/provider';
import * as haptics from '@/design/haptics';

const { threshold, max, activation } = reedMotion.swipeReply;

/** Drag a message right to answer it, as in any messenger. Vertical scrolling wins over it. */
export function SwipeToReply({ children, onReply }: { children: ReactNode; onReply: (() => void) | null }) {
  const { theme } = useReedTheme();
  const x = useSharedValue(0);
  const armed = useSharedValue(false);
  const gesture = useMemo(() => Gesture.Pan()
    .enabled(Boolean(onReply))
    .activeOffsetX(activation)
    .failOffsetX(-activation)
    .failOffsetY([-activation, activation])
    .onUpdate(event => {
      const next = Math.max(0, Math.min(max, event.translationX * 0.6));
      x.set(next);
      const past = next >= threshold;
      if (past !== armed.get()) {
        armed.set(past);
        if (past) runOnJS(haptics.selection)();
      }
    })
    .onEnd(() => {
      if (armed.get() && onReply) runOnJS(onReply)();
    })
    .onFinalize(() => {
      armed.set(false);
      x.set(withSpring(0, reedSprings.snappy));
    }), [armed, onReply, x]);
  const moved = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  const icon = useAnimatedStyle(() => ({
    opacity: interpolate(x.value, [activation, threshold], [0, 1], 'clamp'),
    transform: [{ scale: interpolate(x.value, [activation, threshold], [0.6, 1], 'clamp') }],
  }));
  if (!onReply) return <>{children}</>;
  return (
    <GestureDetector gesture={gesture}>
      <View collapsable={false}>
        <Animated.View style={[{ position: 'absolute', left: 0, top: 0, bottom: 0, justifyContent: 'center', pointerEvents: 'none' }, icon]}>
          <Ionicons name="arrow-undo" size={18} color={String(theme.colors.inkMuted)} />
        </Animated.View>
        <Animated.View style={moved}>{children}</Animated.View>
      </View>
    </GestureDetector>
  );
}
