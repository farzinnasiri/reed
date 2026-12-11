import Svg, { Circle } from 'react-native-svg';
import { Platform, View, StyleSheet, type TextStyle } from 'react-native';
import { ReedText } from '@/components/ui/reed-text';
import { useReedTheme } from '@/design/provider';
import { useEffect, useRef } from 'react';
import Animated, { useAnimatedProps, useSharedValue, withTiming } from 'react-native-reanimated';
import { reedMotion, reedReanimatedEasing } from '@/design/motion';
import { useReedReducedMotion } from '@/design/use-reed-reduced-motion';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

type WorkoutRestRingProps = {
  durationSeconds: number;
  isRunning: boolean;
  remainingSeconds: number;
  size?: number;
  strokeWidth?: number;
};

export function WorkoutRestRing({
  durationSeconds,
  isRunning,
  remainingSeconds,
  size = 228,
  strokeWidth = 14,
}: WorkoutRestRingProps) {
  const { theme } = useReedTheme();
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  // A running ring moves toward the second being counted, so it is empty just as the rest ends.
  const shownSeconds = isRunning ? remainingSeconds - 1 : remainingSeconds;
  const progress =
    durationSeconds > 0 ? Math.max(0, Math.min(1, shownSeconds / durationSeconds)) : 0;
  const strokeDashoffset = circumference * (1 - progress);
  const reducedMotion = useReedReducedMotion();
  const offset = useSharedValue(strokeDashoffset);
  const previous = useRef({ durationSeconds, remainingSeconds, isRunning });
  useEffect(() => {
    const tick = isRunning && previous.current.isRunning
      && previous.current.durationSeconds === durationSeconds
      && previous.current.remainingSeconds - remainingSeconds === 1;
    offset.set(reducedMotion ? strokeDashoffset : withTiming(strokeDashoffset, {
      duration: tick ? reedMotion.timer.tickMs : reedMotion.durations.mode,
      easing: tick ? reedReanimatedEasing.linear : reedReanimatedEasing.easeOut,
    }));
    previous.current = { durationSeconds, remainingSeconds, isRunning };
  }, [durationSeconds, isRunning, offset, reducedMotion, remainingSeconds, strokeDashoffset]);
  const animatedProps = useAnimatedProps(() => ({ strokeDashoffset: offset.get() }));

  return (
    <View style={[styles.shell, { height: size, width: size }]}>
      <Svg height={size} width={size}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={String(theme.colors.surfaceHigh)}
          strokeWidth={strokeWidth}
        />
        <AnimatedCircle
          animatedProps={animatedProps}
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={String(theme.colors.accent)}
          strokeDasharray={circumference}
          strokeLinecap="round"
          strokeWidth={strokeWidth}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      <View style={styles.copy}>
        <RestDigits
          style={{
            color: theme.colors.ink,
            fontSize: Math.round(size * 0.3),
            letterSpacing: -2,
            lineHeight: Math.round(size * 0.28),
          }}
          value={formatSeconds(remainingSeconds)}
        />
        <ReedText style={{ color: theme.colors.inkMuted }} variant="headline">
          {isRunning ? 'Tap to pause' : 'Tap to start'}
        </ReedText>
      </View>
    </View>
  );
}

/**
 * The countdown's digits. Android draws Figtree without tabular figures, so a centred "1:11" → "1:10"
 * would shift sideways every second; there each character sits in its own fixed cell instead.
 */
function RestDigits({ style, value }: { style: TextStyle & { fontSize: number }; value: string }) {
  if (Platform.OS !== 'android') {
    return <ReedText style={style} variant="display">{value}</ReedText>;
  }
  const digit = Math.ceil(style.fontSize * DIGIT_WIDTH);
  return (
    <View accessible accessibilityLabel={value} style={styles.digits}>
      {[...value].map((character, index) => (
        <ReedText
          key={index}
          style={[style, { letterSpacing: 0, textAlign: 'center', width: character === ':' ? Math.ceil(style.fontSize * COLON_WIDTH) : digit }]}
          variant="display"
        >
          {character}
        </ReedText>
      ))}
    </View>
  );
}

// Of the font size: Figtree's widest figure at semibold, and its colon with the -2 tracking the iOS digits use.
const DIGIT_WIDTH = 0.58;
const COLON_WIDTH = 0.26;

function formatSeconds(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

const styles = StyleSheet.create({
  shell: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  digits: {
    flexDirection: 'row',
  },
  copy: {
    alignItems: 'center',
    gap: 8,
    position: 'absolute',
  },
});
