import { useEffect, useState, type ComponentType } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, type ViewProps } from 'react-native';
import { useReedTheme } from '@/design/provider';
import { withColorAlpha } from '@/design/system';

type GlassViewComponent = ComponentType<ViewProps & {
  colorScheme?: 'auto' | 'light' | 'dark';
  glassEffectStyle?: 'clear' | 'regular' | 'none';
  tintColor?: string;
}>;

// Tinted toward `surface` so the glass reads as Reed's dark chrome, not a bright system material.
const GLASS_TINT_ALPHA = 0.55;

/**
 * iOS Liquid Glass, when the installed binary has it. Null on web, Android, Node tests, older iOS
 * and development clients built before `expo-glass-effect` was added: the package registers its
 * native view as soon as it is imported, so the native module is checked first.
 */
function loadGlassView(): GlassViewComponent | null {
  if (Platform.OS !== 'ios') return null;
  try {
    // Expo installs its native modules on `globalThis.expo` before app code runs.
    const nativeModules = (globalThis as { expo?: { modules?: Record<string, unknown> } }).expo?.modules;
    if (!nativeModules?.ExpoGlassEffect) return null;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const glass = require('expo-glass-effect') as typeof import('expo-glass-effect');
    return glass.isLiquidGlassAvailable() && glass.isGlassEffectAPIAvailable()
      ? glass.GlassView as unknown as GlassViewComponent
      : null;
  } catch {
    return null;
  }
}

const NativeGlassView = loadGlassView();

/**
 * Whether floating chrome (the Pulse, the You pill, the composer, Back to Today, Latest) draws
 * on glass. False wherever it is unavailable and while Reduce Transparency is on; callers then keep
 * their solid surface.
 */
export function useFloatingGlass() {
  const available = NativeGlassView !== null;
  const [reduceTransparency, setReduceTransparency] = useState(false);
  useEffect(() => {
    if (!available) return;
    let active = true;
    AccessibilityInfo.isReduceTransparencyEnabled()
      .then(value => { if (active) setReduceTransparency(value); })
      .catch(() => {});
    const subscription = AccessibilityInfo.addEventListener('reduceTransparencyChanged', setReduceTransparency);
    return () => {
      active = false;
      subscription.remove();
    };
  }, [available]);
  return available && !reduceTransparency;
}

/** The glass layer itself: fills its parent, behind the content, never takes touches. */
export function FloatingGlassBackdrop({ radius }: { radius: number }) {
  const { theme } = useReedTheme();
  if (!NativeGlassView) return null;
  return (
    <NativeGlassView
      colorScheme="dark"
      glassEffectStyle="regular"
      tintColor={withColorAlpha(String(theme.colors.surface), GLASS_TINT_ALPHA)}
      style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: 'hidden', pointerEvents: 'none' }]}
    />
  );
}
