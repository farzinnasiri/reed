import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, Fragment, type ComponentType, type PropsWithChildren, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { glowPaletteForAccent, themeForAccent, type ReedAccent } from '../design/system';
import { platformModule } from './helpers/platform-module';

test('native canvas children receive the current palette across the separate renderer root', () => {
  const reducedMotion = { useReedReducedMotion: () => true };
  const motion = { reedMotion: { glow: {}, presence: {} }, setReedMotionReduced() {} };
  const provider = platformModule<{
    ReedThemeProvider: ComponentType<PropsWithChildren>;
    ReedOnboardingThemeProvider: ComponentType<PropsWithChildren<{ gender: string }>>;
  }>('design/provider.tsx', {
    '@react-native-async-storage/async-storage': { getItem: async () => null, setItem: async () => {} },
    './motion': motion,
    './use-reed-reduced-motion': reducedMotion,
    './use-accent-appearance': { useAccentAppearance: (accent: ReedAccent) => ({
      theme: themeForAccent(accent), glowPalette: glowPaletteForAccent(accent),
    }) },
  });
  const shared = <T,>(value: T) => ({ get: () => value, set(next: T) { value = next; } });
  let drawing: ReactNode;
  const gradients: string[][] = [];
  const { ReedGlowField } = platformModule<{ ReedGlowField: React.ComponentType<Record<string, unknown>> }>(
    'components/reed/presence/reed-glow-field.native.tsx', {
      '@shopify/react-native-skia': {
        // Skia creates a separate React root. Render these children independently below.
        Canvas: ({ children }: { children: ReactNode }) => { drawing = children; return null; },
        Group: Fragment,
        Circle: ({ children }: { children: ReactNode }) => children,
        RadialGradient: ({ colors }: { colors: string[] | { get(): string[] } }) => {
          gradients.push(Array.isArray(colors) ? colors : colors.get());
          return null;
        },
        vec: (x: number, y: number) => ({ x, y }),
      },
      'expo-sensors': {},
      'react-native-reanimated': {
        useSharedValue: shared,
        useDerivedValue: (read: () => unknown) => ({ get: read }),
        useFrameCallback: () => ({ setActive() {} }),
        interpolateColor: (_value: number, _range: number[], colors: string[]) => colors[0],
      },
      '@/design/motion': motion,
      '@/design/provider': provider,
      '@/design/use-reed-reduced-motion': reducedMotion,
      './use-presence-activity': { usePresenceActivity: () => false },
      './use-low-power': { useLowPower: () => false },
    },
  );
  for (const gender of ['male', 'female']) {
    gradients.length = 0;
    renderToStaticMarkup(createElement(provider.ReedThemeProvider, null,
      createElement(provider.ReedOnboardingThemeProvider, { gender },
        createElement(ReedGlowField, {
          semanticState: 'resting', state: shared('resting'), wordAt: shared(0), receivedAt: shared(0),
          width: 390, height: 844, heroY: null,
        }))));
    // This root has no theme provider, just like the native Skia drawing tree.
    renderToStaticMarkup(createElement(Fragment, null, drawing));
    const palette = glowPaletteForAccent(gender === 'female' ? 'rose' : 'blue');
    assert.deepEqual(gradients.map(colors => colors[0]), [palette.accent, palette.light, palette.deep, palette.wave]);
  }
});
