import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { platformModule } from './helpers/platform-module';

test('focus does not snap the mascot to its constrained position before the size transition starts', async () => {
  const dom = new JSDOM('<div id="root"></div>');
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const styles: Array<() => any> = [];
  const values: any[] = [];
  const useSharedValue = (initial: number) => {
    const ref = useRef<any>(null);
    if (!ref.current) {
      let current = initial;
      ref.current = { get value() { return current; }, set value(next: any) { if (typeof next === 'number') current = next; }, get() { return this.value; }, set(next: any) {
        // Keep timed animations at their starting frame until this harness explicitly advances them.
        if (typeof next === 'number') this.value = next;
      } };
      values.push(ref.current);
    }
    return ref.current;
  };
  const renderedStyles: any[] = [];
  const Host = (props: any) => {
    renderedStyles.push(props.style);
    return createElement('div', null, props.children);
  };
  const Platform = { OS: 'ios' as 'ios' | 'web' };
  const mocks = {
    'react-native': { Platform, View: Host, StyleSheet: { create: (s: unknown) => s, absoluteFill: {} } },
    'react-native-reanimated': { __esModule: true, default: { View: Host }, useSharedValue,
      useAnimatedStyle(fn: () => unknown) { styles.push(fn); return {}; },
      withTiming: () => ({ animation: true }), withSpring: () => ({ animation: true }), ReduceMotion: { Never: 'never' } },
    '@/design/motion': { reedMotion: { composer: { editingMs: 125 }, today: { nodDelayMs: 100000 }, durations: { standard: 180 } }, reedSprings: {}, reedReanimatedEasing: {} },
    '@/design/system': { reedHomeMascotMetrics: { quietScale: 1 } },
    '@/design/use-reed-reduced-motion': { useReedReducedMotion: () => false },
    '@/design/use-entry-animation': { useEntryAnimation: () => ({}) },
    './presence/mascot-touch': { MascotTouch: Host },
    './presence-row': { PRESENCE_ROW_HEIGHT: 132 },
    './mascot': { mascotSizes: { hero: 150, corner: 96 }, ReedMascot: () => null },
  };
  const { PresenceMascot } = platformModule<typeof import('../components/reed/presence-mascot')>('components/reed/presence-mascot.tsx', mocks);
  const root = createRoot(document.getElementById('root')!);
  const props: any = { editing: false, keyboardOpen: false, headerBottom: 120,
    hero: { cx: 195, cy: 400, size: 150 }, corner: { cx: 60, cy: 300, size: 96 },
    keyboardLift: { get: () => 0 }, keyboardProgress: { get: () => 0 },
    scrollY: { value: 0 }, mascot: { act() {} }, placement: 'hero', state: 'idle', onTalk() {} };
  try {
    await act(async () => root.render(createElement(PresenceMascot, props)));
    const before = styles.at(-1)!();
    await act(async () => root.render(createElement(PresenceMascot, { ...props, editing: true })));
    const after = styles.at(-1)!();
    assert.deepEqual(after.transform, before.transform, 'focus frame must begin at the previous position and size');
    assert.equal(after.opacity, before.opacity);
    // Advance and reverse the actual shared editing progress: all intermediate geometry stays continuous.
    let previousY = after.transform[1].translateY;
    for (const p of [0.01, 0.02, 0.03, 0.02, 0.01, 0]) {
      values[0].value = p;
      const frame = styles.at(-1)!();
      assert.ok(Math.abs(frame.transform[1].translateY - previousY) < 3);
      previousY = frame.transform[1].translateY;
    }
    // Blur can arrive while the native keyboard is only halfway down. Its progress must own
    // expansion even if a focus animation has not caught up yet.
    let keyboardP = 1;
    const closing = { ...props, editing: false, keyboardOpen: true,
      keyboardProgress: { get: () => keyboardP }, keyboardLift: { get: () => 180 * keyboardP } };
    await act(async () => root.render(createElement(PresenceMascot, closing)));
    values[0].value = 1; // delayed focus transition still at its editing endpoint
    values[6].value = 600; // enough room for the authored size at every keyboard position
    keyboardP = 0.5;
    assert.equal(styles.at(-1)!().transform[2].scale, (150 + (96 - 150) * 0.5) / 150,
      'dismissal must expand with the keyboard, not wait for a second focus animation');

    // On web, RN Web drops `pointerEvents: 'box-none'`, turning a full-screen overlay into a tap
    // trap. Verify web uses `none` on the layer and `auto` on the mascot child.
    Platform.OS = 'web';
    renderedStyles.length = 0;
    await act(async () => root.render(createElement(PresenceMascot, { ...props, editing: false, keyboardOpen: false })));
    const flat = (entry: any) => Object.assign({}, ...(Array.isArray(entry) ? entry : [entry]));
    assert.equal(flat(renderedStyles[0]).pointerEvents, 'none', 'web mascot overlay must pass background taps through');
    assert.equal(flat(renderedStyles[1]).pointerEvents, 'auto', 'web mascot itself must remain tappable');
  } finally {
    await act(async () => root.unmount()); dom.window.close();
  }
});
