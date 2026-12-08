import { useEffect, useState, type ComponentType } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, type ViewProps } from 'react-native';
import { reedMotion } from '@/design/motion';
import { withColorAlpha } from '@/design/system';

type WorkoutGlassViewComponent = ComponentType<ViewProps & {
  colorScheme?: 'auto' | 'light' | 'dark';
  glassEffectStyle?: 'clear' | 'regular' | 'none' | { style: 'clear' | 'regular' | 'none'; animate?: boolean; animationDuration?: number };
  tintColor?: string;
}>;

/**
 * Liquid Glass for the floating workout chrome only (the session strip). Loaded lazily so a dev
 * client built before `expo-glass-effect` was added falls back to the solid fill without crashing.
 */
function loadWorkoutGlassView(): WorkoutGlassViewComponent | null {
  if (Platform.OS !== 'ios') return null;
  try {
    const nativeModules = (globalThis as { expo?: { modules?: Record<string, unknown> } }).expo?.modules;
    if (!nativeModules?.ExpoGlassEffect) return null;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const glass = require('expo-glass-effect') as typeof import('expo-glass-effect');
    return glass.isLiquidGlassAvailable() && glass.isGlassEffectAPIAvailable()
      ? glass.GlassView as unknown as WorkoutGlassViewComponent
      : null;
  } catch {
    return null;
  }
}

const NativeGlassView = loadWorkoutGlassView();

/** Glass is on where the device supports it, and off while Reduce Transparency is on. */
export function useWorkoutChromeGlass() {
  const available = NativeGlassView !== null;
  const [reduceTransparency, setReduceTransparency] = useState(false);
  useEffect(() => {
    if (!available) return;
    let mounted = true;
    void AccessibilityInfo.isReduceTransparencyEnabled().then(value => { if (mounted) setReduceTransparency(value); }).catch(() => {});
    const subscription = AccessibilityInfo.addEventListener('reduceTransparencyChanged', setReduceTransparency);
    return () => { mounted = false; subscription.remove(); };
  }, [available]);
  return available && !reduceTransparency;
}

// The solid fill shows through this much, so the glass stays dark and the strip's text keeps its contrast.
const TINT_ALPHA = 0.72;

/**
 * A glass layer behind chrome content. Mount it only where `useWorkoutChromeGlass()` is true. `hidden`
 * dissolves it natively (UIKit animates the effect away); fading a glass view's opacity renders it wrong.
 */
export function WorkoutChromeGlass({
  fill,
  hidden = false,
  radius,
}: {
  /** The chrome's solid fill, tinted into the glass. */
  fill: string;
  hidden?: boolean;
  radius: number;
}) {
  if (!NativeGlassView) return null;
  return (
    <NativeGlassView
      colorScheme="dark"
      glassEffectStyle={{
        style: hidden ? 'none' : 'regular',
        animate: true,
        animationDuration: reedMotion.durations.mode / 1000,
      }}
      tintColor={withColorAlpha(fill, TINT_ALPHA)}
      style={[StyleSheet.absoluteFill, { borderRadius: radius, pointerEvents: 'none' }]}
    />
  );
}
