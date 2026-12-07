import { useCallback, useEffect, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import Animated, {
  Easing,
  cancelAnimation,
  interpolateColor,
  useAnimatedProps,
  useAnimatedStyle,
  useDerivedValue,
  useFrameCallback,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { reedMotion, reedSprings } from '@/design/motion';
import { useReedTheme } from '@/design/provider';
import { useReedReducedMotion } from '@/design/use-reed-reduced-motion';
import { useComposerVoiceLevel } from './reed-composer-context';

/**
 * Fold: the seven strokes that draw the microphone become the waveform.
 * `full` spreads them across the field, `typing` keeps a compact wave in the mic slot,
 * `idle` gathers them back into the microphone. Geometry runs on the UI runtime.
 */
export type FoldMode = 'idle' | 'full' | 'typing';
export type FoldTone = 'idle' | 'recording' | 'ending';
export type FoldGeometry = { micX: SharedValue<number>; fieldX: SharedValue<number>; rightX: SharedValue<number>; rowHeight: SharedValue<number> };

const MODE_INDEX: Record<FoldMode, number> = { idle: 0, full: 1, typing: 2 };
const TONE_INDEX: Record<FoldTone, number> = { idle: 0, recording: 1, ending: 2 };
const POINTS = 14;
const STROKES = 7;
const GLYPH_SCALE = 0.78;
/** Space the elapsed time takes at the field's left edge in full mode. */
export const FOLD_TIMER_WIDTH = 42;
// Seven continuous strokes: capsule halves, cradle halves, stem and two base halves.
// Each is two cubic segments (seven points) so it can interpolate into a straight bar.
function line(x: number, y1: number, y2: number) {
  'worklet';
  return [x, y1, x, y1, x, y1, x, (y1 + y2) / 2, x, y2, x, y2, x, y2];
}
const MIC = [
  [-0.5, -10, -5, -10, -5, -8, -5, -5, -5, 3, -5, 5, -0.5, 5],
  [0.5, -10, 5, -10, 5, -8, 5, -5, 5, 3, 5, 5, 0.5, 5],
  [-9, 0, -9, 8, -5, 10, 0, 10, 0, 10, 0, 10, 0, 10],
  [9, 0, 9, 8, 5, 10, 0, 10, 0, 10, 0, 10, 0, 10],
  line(0, 10, 14),
  [-5, 14, -5, 14, -5, 14, -2.5, 14, 0, 14, 0, 14, 0, 14],
  [0, 14, 0, 14, 0, 14, 2.5, 14, 5, 14, 5, 14, 5, 14],
].flat().map(value => value * GLYPH_SCALE);
// Stroke i lands on bar ORDER[i]; the stem takes the centre bar.
const ORDER = [2, 4, 1, 5, 3, 0, 6];
const ENVELOPE = [0.3, 0.52, 0.82, 1, 0.82, 0.52, 0.3];

function destination(mode: number, micX: number, fieldX: number, rightX: number, rowHeight: number, now: number, level: number, reduced: boolean) {
  'worklet';
  const cy = rowHeight - 20;
  const out: number[] = new Array(STROKES * POINTS);
  if (mode === 0) {
    for (let k = 0; k < out.length; k++) out[k] = MIC[k] + (k % 2 === 0 ? micX : cy - 2 * GLYPH_SCALE);
    return out;
  }
  let center = micX, spread = 3, max = 15;
  if (mode === 1) {
    const left = fieldX + FOLD_TIMER_WIDTH, right = rightX;
    center = (left + right) / 2;
    spread = Math.min(12, Math.max(3, (right - left - 12) / 6));
    max = 25;
  }
  // Level is the microphone meter. The slow sines keep silence from looking frozen.
  const presence = reduced ? 0.7 : 0.38 + 0.62 * level;
  for (let i = 0; i < STROKES; i++) {
    const j = ORDER[i];
    const gain = reduced ? 1 : 0.8 + 0.16 * Math.sin(now / 142 + j * 0.62) + 0.12 * Math.sin(now / 263 - j * 0.9);
    const height = Math.max(2.5, max * ENVELOPE[j] * gain * presence);
    const x = center + (j - 3) * spread;
    const bar = line(x, cy - height / 2, cy + height / 2);
    for (let k = 0; k < POINTS; k++) out[i * POINTS + k] = bar[k];
  }
  return out;
}

export function FoldStrokes({ geometry, mode, tone }: { geometry: FoldGeometry; mode: FoldMode; tone: FoldTone }) {
  const { theme } = useReedTheme();
  const reduced = useReedReducedMotion();
  const meter = useComposerVoiceLevel();
  const level = useSharedValue(0);
  const clock = useSharedValue(0);
  const modeValue = useSharedValue(MODE_INDEX[mode]);
  const toneValue = useSharedValue(TONE_INDEX[tone]);
  // Morph progress is its own timing animation; the clock only drives the live wave.
  const morph = useSharedValue(1);
  // The strokes as drawn when the mode changed. Captured from the component, not inside the
  // derived value: `modify` from a mapper is deferred on web, which drew the end shape first.
  const origin = useSharedValue<number[] | null>(null);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const live = mode !== 'idle';

  const frames = useFrameCallback(() => { clock.set(Date.now()); }, false);
  useEffect(() => () => { if (settle.current) clearTimeout(settle.current); }, []);
  useEffect(() => { level.set(reduced ? 0 : withTiming(live ? meter : 0, { duration: 90 })); }, [level, live, meter, reduced]);
  useEffect(() => { toneValue.set(withTiming(TONE_INDEX[tone], { duration: reedMotion.durations.standard })); }, [tone, toneValue]);

  const points = useDerivedValue(() => {
    const now = clock.get();
    const target = modeValue.get();
    const progress = morph.get();
    const next = destination(target, geometry.micX.get(), geometry.fieldX.get(), geometry.rightX.get(), geometry.rowHeight.get(), now, level.get(), reduced);
    const from = origin.get();
    // Reversing mid-morph starts from the strokes as currently drawn, so nothing jumps.
    return from && progress < 1 ? next.map((value, k) => from[k] + (value - from[k]) * progress) : next;
  });
  useEffect(() => {
    if (modeValue.get() === MODE_INDEX[mode]) return;
    origin.set(reduced ? null : points.get());
    clock.set(Date.now());
    morph.set(0);
    modeValue.set(MODE_INDEX[mode]);
    morph.set(reduced ? 1 : withTiming(1, { duration: reedMotion.durations.mode, easing: Easing.bezier(0.77, 0, 0.175, 1) }));
    if (settle.current) clearTimeout(settle.current);
    if (reduced) { frames.setActive(false); return; }
    frames.setActive(true);
    if (!live) settle.current = setTimeout(() => frames.setActive(false), reedMotion.durations.mode + 80);
  }, [clock, frames, live, mode, modeValue, morph, origin, points, reduced]);
  const colors = [String(theme.colors.inkSecondary), String(theme.colors.accentInk), String(theme.colors.dataWarm)];

  return (
    <View style={[StyleSheet.absoluteFill, { pointerEvents: 'none' }]}>
      <Svg height="100%" width="100%">
        {Array.from({ length: STROKES }, (_, index) => <Stroke colors={colors} index={index} key={index} points={points} tone={toneValue} />)}
      </Svg>
    </View>
  );
}

const AnimatedPath = Animated.createAnimatedComponent(Path);
function Stroke({ colors, index, points, tone }: { colors: string[]; index: number; points: SharedValue<number[]>; tone: SharedValue<number> }) {
  const props = useAnimatedProps(() => {
    const all = points.get();
    const p = (k: number) => Math.round(all[index * POINTS + k] * 100) / 100;
    return {
      d: `M${p(0)} ${p(1)}C${p(2)} ${p(3)} ${p(4)} ${p(5)} ${p(6)} ${p(7)}C${p(8)} ${p(9)} ${p(10)} ${p(11)} ${p(12)} ${p(13)}`,
      stroke: interpolateColor(tone.get(), [0, 1, 2], colors),
    };
  });
  return <AnimatedPath animatedProps={props} fill="none" strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} />;
}

/** Keeps layout-driven stroke anchors moving with the composer's own layout spring. */
export function useFoldGeometry(): FoldGeometry & { place: (key: keyof FoldGeometry, value: number) => void } {
  const reduced = useReedReducedMotion();
  const micX = useSharedValue(0);
  const fieldX = useSharedValue(0);
  const rightX = useSharedValue(0);
  const rowHeight = useSharedValue(40);
  const place = useCallback((key: keyof FoldGeometry, value: number) => {
    const target = { micX, fieldX, rightX, rowHeight }[key];
    const first = key !== 'rowHeight' && target.get() === 0;
    target.set(first || reduced ? value : withSpring(value, reedSprings.smooth));
  }, [fieldX, micX, reduced, rightX, rowHeight]);
  return useMemo(() => ({ micX, fieldX, rightX, rowHeight, place }), [fieldX, micX, place, rightX, rowHeight]);
}

/** Slow dashed ring: earlier speech is still becoming text. */
export function PendingRing({ size = 40 }: { size?: number }) {
  const { theme } = useReedTheme();
  const reduced = useReedReducedMotion();
  const turn = useSharedValue(0);
  useEffect(() => {
    if (reduced) { cancelAnimation(turn); turn.set(0); return; }
    turn.set(0);
    turn.set(withRepeat(withTiming(360, { duration: 2400, easing: Easing.linear }), -1, false));
    return () => cancelAnimation(turn);
  }, [reduced, turn]);
  const style = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.get()}deg` }] }));
  const radius = size / 2 - 2;
  return (
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', width: size, height: size }, style]}>
      <Svg height={size} width={size}>
        <Circle cx={size / 2} cy={size / 2} fill="none" r={radius} stroke={String(theme.colors.accentInk)} strokeDasharray="3 5" strokeLinecap="round" strokeWidth={1.35} />
      </Svg>
    </Animated.View>
  );
}

// Arrow (send) to rounded square (finish). Four bars reposition instead of crossfading icons.
const BARS = [
  { left: 2, top: 9, width: 16, from: { x: 0, y: 0, rotate: -90, scale: 1, opacity: 1 }, to: { x: -5, y: 0, rotate: 90, scale: 0.625, opacity: 1 } },
  { left: 2, top: 5, width: 10, from: { x: 0, y: 0, rotate: -45, scale: 1, opacity: 1 }, to: { x: 3, y: -1, rotate: 0, scale: 1, opacity: 1 } },
  { left: 8, top: 5, width: 10, from: { x: 0, y: 0, rotate: 45, scale: 1, opacity: 1 }, to: { x: -3, y: 9, rotate: 0, scale: 1, opacity: 1 } },
  { left: 5, top: 9, width: 10, from: { x: 0, y: 0, rotate: 90, scale: 0.4, opacity: 0 }, to: { x: 5, y: 0, rotate: 90, scale: 1, opacity: 1 } },
] as const;

export function ActionGlyph({ color, square }: { color: string; square: boolean }) {
  const reduced = useReedReducedMotion();
  const progress = useSharedValue(square ? 1 : 0);
  useEffect(() => {
    progress.set(reduced ? (square ? 1 : 0) : withTiming(square ? 1 : 0, { duration: reedMotion.durations.mode, easing: Easing.bezier(0.77, 0, 0.175, 1) }));
  }, [progress, reduced, square]);
  return (
    <View pointerEvents="none" style={{ width: 20, height: 20 }}>
      {BARS.map((bar, index) => <ActionBar bar={bar} color={color} key={index} progress={progress} />)}
    </View>
  );
}
function ActionBar({ bar, color, progress }: { bar: (typeof BARS)[number]; color: string; progress: SharedValue<number> }) {
  const style = useAnimatedStyle(() => {
    const t = progress.get();
    const mix = (a: number, b: number) => a + (b - a) * t;
    return {
      backgroundColor: withTiming(color, { duration: reedMotion.durations.standard }),
      opacity: bar.from.opacity === bar.to.opacity ? 1 : Math.min(1, t * 2.5),
      transform: [{ translateX: mix(bar.from.x, bar.to.x) }, { translateY: mix(bar.from.y, bar.to.y) }, { rotate: `${mix(bar.from.rotate, bar.to.rotate)}deg` }, { scaleX: mix(bar.from.scale, bar.to.scale) }],
    };
  });
  return <Animated.View style={[{ position: 'absolute', left: bar.left, top: bar.top, width: bar.width, height: 2, borderRadius: 1 }, style]} />;
}

export function KeyboardGlyph({ color, size = 21 }: { color: string; size?: number }) {
  return (
    <Svg fill="none" height={size} stroke={color} strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} viewBox="0 0 24 24" width={size}>
      <Rect height={14} rx={3} width={18} x={3} y={5} />
      <Path d="M7 9h.01M12 9h.01M17 9h.01M7 12h.01M12 12h.01M17 12h.01M8 16h8" />
    </Svg>
  );
}
