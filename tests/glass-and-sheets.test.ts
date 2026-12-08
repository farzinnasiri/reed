import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createSheetLifecycle } from '../components/ui/reed-sheet-lifecycle';
import { reedTheme } from '../design/system';
import { platformModule } from './helpers/platform-module';

type GlassModule = typeof import('../components/ui/glass-surface');

function glassModule(platform: string, glass: unknown) {
  const rendered: { tag: string; props: Record<string, unknown> }[] = [];
  const host = (tag: string) => ({ children, ...props }: Record<string, unknown> & { children?: ReactNode }) => {
    rendered.push({ tag, props });
    return createElement('div', null, children);
  };
  const module = platformModule<GlassModule>('components/ui/glass-surface.tsx', {
    'react-native': {
      Platform: { OS: platform },
      StyleSheet: { hairlineWidth: 0.5 },
      View: host('View'),
      AccessibilityInfo: {
        isReduceTransparencyEnabled: async () => false,
        addEventListener: () => ({ remove() {} }),
      },
    },
    'expo-glass-effect': glass,
    '@/design/provider': { useReedTheme: () => ({ theme: reedTheme }) },
  });
  return { module, rendered, host };
}

function flatStyle(style: unknown): Record<string, unknown> {
  return Array.isArray(style) ? Object.assign({}, ...style.map(flatStyle)) : (style as Record<string, unknown>) ?? {};
}

test('liquid glass loads only on iOS, and only when the binary can draw it', () => {
  const { module } = glassModule('ios', {});
  let loads = 0;
  const available = { isGlassEffectAPIAvailable: () => true, isLiquidGlassAvailable: () => true };
  assert.equal(module.loadLiquidGlass('android', () => { loads++; return available as never; }), null);
  assert.equal(module.loadLiquidGlass('web', () => { loads++; return available as never; }), null);
  assert.equal(loads, 0, 'Android and web never touch the package');
  // A development client built before the module was added throws when the native view is required.
  assert.equal(module.loadLiquidGlass('ios', () => { throw new Error("Cannot find native module 'ExpoGlassEffect'"); }), null);
  // iOS before 26, or an iOS 26 beta without the API.
  assert.equal(module.loadLiquidGlass('ios', () => ({ ...available, isLiquidGlassAvailable: () => false }) as never), null);
  assert.equal(module.loadLiquidGlass('ios', () => ({ ...available, isGlassEffectAPIAvailable: () => false }) as never), null);
  assert.equal(module.loadLiquidGlass('ios', () => available as never), available);
});

for (const [platform, glass] of [
  ['web', undefined],
  ['android', undefined],
  ['ios', { isGlassEffectAPIAvailable: () => true, isLiquidGlassAvailable: () => false }],
  ['ios', new Proxy({}, { get() { throw new Error('native module missing'); } })],
] as const) {
  test(`GlassSurface falls back to a solid dark surface with a hairline (${platform}${glass ? ', no liquid glass' : ''})`, () => {
    const { module, rendered } = glassModule(platform, glass);
    const html = renderToStaticMarkup(createElement(module.GlassSurface, { radius: 16 }, 'close'));
    assert.match(html, /close/);
    const surface = rendered.find(entry => entry.tag === 'View');
    assert.ok(surface, 'renders a plain View');
    const style = flatStyle(surface.props.style);
    assert.equal(style.backgroundColor, reedTheme.colors.surfaceRaised);
    assert.equal(style.borderColor, reedTheme.colors.glassBorder);
    assert.equal(style.borderWidth, 0.5);
    assert.equal(style.borderRadius, 16);
    assert.equal(renderToStaticMarkup(createElement(module.GlassGroup, null, 'group')), '<div>group</div>');
  });
}

test('GlassSurface on iOS 26 is dark, tinted liquid glass with no fallback fill', () => {
  const rendered: Record<string, unknown>[] = [];
  const GlassView = ({ children, ...props }: Record<string, unknown> & { children?: ReactNode }) => {
    rendered.push(props);
    return createElement('div', null, children);
  };
  const { module } = glassModule('ios', { isGlassEffectAPIAvailable: () => true, isLiquidGlassAvailable: () => true, GlassView, GlassContainer: GlassView });
  renderToStaticMarkup(createElement(module.GlassSurface, null, 'nav'));
  assert.equal(rendered.length, 1);
  assert.equal(rendered[0].colorScheme, 'dark');
  assert.equal(rendered[0].tintColor, reedTheme.colors.glassTint);
  assert.equal(rendered[0].isInteractive, false);
  const style = flatStyle(rendered[0].style);
  assert.equal(style.borderRadius, reedTheme.radii.pill);
  assert.equal(style.backgroundColor, undefined, 'the glass is not painted over');
});

function lifecycle() {
  const calls: string[] = [];
  const sheet = createSheetLifecycle({ present: () => calls.push('present'), close: () => calls.push('close') });
  return { calls, sheet };
}

test('a sheet closes once: repeat dismissals and a dismiss after unmount never reach gorhom', () => {
  const { calls, sheet } = lifecycle();
  sheet.dismiss();
  assert.deepEqual(calls, [], 'closing a sheet that never opened does nothing');
  sheet.present();
  sheet.shown();
  sheet.dismiss();
  sheet.dismiss();
  sheet.hiding();
  assert.deepEqual(calls, ['present', 'close']);
  assert.equal(sheet.dismissed(), 'closed');
  // The parent's `open` usually goes false after onDismiss. Dismissing an unmounted modal again is
  // what used to strand gorhom in DISMISSING, so a later present rendered nothing.
  sheet.dismiss();
  assert.deepEqual(calls, ['present', 'close']);
  sheet.present();
  assert.deepEqual(calls, ['present', 'close', 'present'], 'the next present still goes through');
  assert.equal(sheet.phase, 'opening');
});

test('a close asked for before the sheet appears waits for it instead of being dropped', () => {
  const { calls, sheet } = lifecycle();
  sheet.present();
  sheet.dismiss();
  assert.deepEqual(calls, ['present'], 'gorhom has not mounted yet: a close now would be lost');
  sheet.shown();
  assert.deepEqual(calls, ['present', 'close']);
  sheet.shown();
  assert.deepEqual(calls, ['present', 'close'], 'the held close runs once');
  assert.equal(sheet.dismissed(), 'closed');
});

test('open, close and open again before the sheet appears leaves it open', () => {
  const { calls, sheet } = lifecycle();
  sheet.present();
  sheet.dismiss();
  sheet.present();
  sheet.shown();
  assert.deepEqual(calls, ['present', 'present']);
  assert.equal(sheet.phase, 'open');
});

test('reopening while closing brings the sheet back instead of reporting a dismissal', () => {
  const { calls, sheet } = lifecycle();
  sheet.present();
  sheet.shown();
  sheet.dismiss();
  sheet.hiding();
  sheet.present();
  assert.deepEqual(calls, ['present', 'close', 'present']);
  // gorhom turned around: it reports the move back up.
  sheet.shown();
  assert.equal(sheet.phase, 'open');

  // If gorhom finished closing anyway, the parent is not told it closed: the sheet is shown again.
  sheet.dismiss();
  sheet.present();
  assert.equal(sheet.dismissed(), 'reopen');
  assert.equal(sheet.phase, 'closed');
  sheet.present();
  assert.equal(sheet.phase, 'opening');
});

test('a drag or scrim close is tracked, and a programmatic close after it is not sent twice', () => {
  const { calls, sheet } = lifecycle();
  sheet.present();
  sheet.shown();
  sheet.hiding();
  sheet.dismiss();
  assert.deepEqual(calls, ['present']);
  assert.equal(sheet.dismissed(), 'closed');
  // Dragged down, then let go above the threshold: it springs back and stays open.
  sheet.present();
  sheet.shown();
  sheet.hiding();
  sheet.shown();
  assert.equal(sheet.phase, 'open');
  sheet.dismiss();
  assert.deepEqual(calls, ['present', 'present', 'close']);
});
