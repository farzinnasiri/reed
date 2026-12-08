import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, View, type ViewProps } from 'react-native';
import { useReedTheme } from '@/design/provider';

type GlassModule = typeof import('expo-glass-effect');

/**
 * `expo-glass-effect` when this binary can draw Liquid Glass (iOS 26+ with the native module built
 * in), otherwise null. Only iOS loads the package. It is required lazily inside a try: a development
 * client built before the module was added has no native view, and importing it there throws at
 * module load, which must fall back rather than take the screen down.
 */
export function loadLiquidGlass(
  platform: string = Platform.OS,
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- lazy on purpose: see above.
  load: () => GlassModule = () => require('expo-glass-effect') as GlassModule,
): GlassModule | null {
  if (platform !== 'ios') return null;
  try {
    const glass = load();
    return glass.isGlassEffectAPIAvailable() && glass.isLiquidGlassAvailable() ? glass : null;
  } catch {
    return null;
  }
}

let resolved: GlassModule | null | undefined;
function liquidGlass() {
  if (resolved === undefined) resolved = loadLiquidGlass();
  return resolved;
}

// Reduce Transparency asks for opaque chrome; honour it with the solid fallback.
function useReduceTransparency(active: boolean) {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    if (!active) return;
    let live = true;
    AccessibilityInfo.isReduceTransparencyEnabled().then(value => { if (live) setReduce(value); }, () => {});
    const subscription = AccessibilityInfo.addEventListener('reduceTransparencyChanged', setReduce);
    return () => {
      live = false;
      subscription.remove();
    };
  }, [active]);
  return reduce;
}

type GlassSurfaceProps = ViewProps & {
  /** Corner radius; glass needs it on the view itself to shape the effect. Defaults to a pill. */
  radius?: number;
  /** Native glass reacts to touch. Set only on chrome that is itself the control; fixed at mount. */
  interactive?: boolean;
};

/**
 * Floating chrome only: nav pills, docks, a sheet's close button, floating controls. Never a content
 * surface, never behind text people read at length. On iOS 26+ it is Liquid Glass tinted with
 * Reed's dark `glassTint`, always in the dark scheme. Everywhere else (Android, web, older iOS,
 * Reduce Transparency) it is a solid `surfaceRaised` fill with a `glassBorder` hairline: no blur.
 */
export function GlassSurface({ children, interactive = false, radius, style, ...props }: GlassSurfaceProps) {
  const { theme } = useReedTheme();
  const glass = liquidGlass();
  const reduceTransparency = useReduceTransparency(glass !== null);
  const shape = { borderRadius: radius ?? theme.radii.pill };

  if (glass && !reduceTransparency) {
    return (
      <glass.GlassView
        {...props}
        colorScheme="dark"
        glassEffectStyle="regular"
        isInteractive={interactive}
        style={[shape, style]}
        tintColor={theme.colors.glassTint}
      >
        {children}
      </glass.GlassView>
    );
  }

  return (
    <View
      {...props}
      style={[
        shape,
        { backgroundColor: theme.colors.surfaceRaised, borderColor: theme.colors.glassBorder, borderWidth: StyleSheet.hairlineWidth },
        style,
      ]}
    >
      {children}
    </View>
  );
}

/**
 * Glass surfaces close enough to each other merge into one shape on iOS 26+ (`spacing` is how near
 * they must be). Elsewhere it is a plain view.
 */
export function GlassGroup({ children, spacing, ...props }: ViewProps & { spacing?: number }) {
  const glass = liquidGlass();
  if (glass) return <glass.GlassContainer {...props} spacing={spacing}>{children}</glass.GlassContainer>;
  return <View {...props}>{children}</View>;
}
