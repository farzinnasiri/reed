import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform, StyleSheet } from 'react-native';
import { reedMotion } from '@/design/motion';
import { withColorAlpha } from '@/design/system';

/**
 * Liquid Glass for the floating workout chrome only (the session strip). iOS 26+ draws a dark-tinted glass
 * pill; everywhere else (web, Android, older iOS, iOS 26 betas without the API) the strip keeps its solid
 * fill. Cards, set rows and the recap stay solid, so numbers read cleanly mid-workout.
 */
const glassSupported = (() => {
  if (Platform.OS !== 'ios') return false;
  try {
    return isLiquidGlassAvailable() && isGlassEffectAPIAvailable();
  } catch {
    return false;
  }
})();

/** Glass is on where the device supports it, and off while Reduce Transparency is on. */
export function useWorkoutChromeGlass() {
  const [reduceTransparency, setReduceTransparency] = useState(false);
  useEffect(() => {
    if (!glassSupported) return;
    let mounted = true;
    void AccessibilityInfo.isReduceTransparencyEnabled().then(value => { if (mounted) setReduceTransparency(value); });
    const subscription = AccessibilityInfo.addEventListener('reduceTransparencyChanged', setReduceTransparency);
    return () => { mounted = false; subscription.remove(); };
  }, []);
  return glassSupported && !reduceTransparency;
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
  return (
    <GlassView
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
