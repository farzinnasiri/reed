import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { reedTheme } from '../design/system';
import { platformModule } from './helpers/platform-module';

test('Today anchors use local layout and update when an ancestor moves without resizing the slot', async () => {
  const dom = new JSDOM('<div id="root"></div>');
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const hosts = new WeakMap<Element, any>();
  const Host = (props: any) => createElement('div', { ref(node: HTMLDivElement | null) {
    if (!node) return;
    hosts.set(node, props);
    Object.assign(node, { measureInWindow() { throw new Error('presentation coordinates must not feed the layout anchor'); } });
    if (props.ref) props.ref.current = node;
  } }, props.children);
  const mocks = {
    'react-native': { Pressable: Host, View: Host, StyleSheet: { create: (s: unknown) => s },
      useWindowDimensions: () => ({ width: 390, height: 844 }) },
    'react-native-reanimated': { __esModule: true, default: { View: Host, ScrollView: Host }, useAnimatedScrollHandler: (fn: unknown) => fn },
    '@expo/vector-icons/Ionicons': { __esModule: true, default: () => null },
    'expo-router': { router: { push() {} } },
    'convex/react': { useQuery: () => null },
    '@/convex/_generated/api': { api: { journeys: { getMap: 'journeys.getMap' } } },
    '@/components/home/app-routes': { appViewRoutes: { map: '/(app)/map' } },
    '@/design/provider': { useReedTheme: () => ({ theme: reedTheme }) },
    '@/design/motion': { getTapScaleStyle: () => ({}), reedMotion: { today: {} } },
    '@/design/use-entry-animation': { useEntryAnimation: () => ({}) },
    '@/components/ui/reed-text': { ReedText: Host },
    '@/components/home/use-five-minute-now': { useFiveMinuteNow: () => 1800000000000 },
    '@/components/home/pulse/use-pulse': { usePulse: () => null },
    '../mascot': { mascotSizes: { hero: 150, heroSmall: 112 } },
    '../reply-chip': { REPLY_CHIP_STAGGER_MS: 0, ReplyChip: () => null },
    '../widgets/registry': { ReedWidgetView: () => null },
    '../reed.styles': { styles: { column: {} } },
    '../markdown-text': { MarkdownText: () => null },
    './use-greeting': { useGreeting: () => null },
    './today-cards': { TodayCardView: () => null },
    './use-today-cards': { useTodayCards: () => ({ cards: [], dismiss() {} }) },
    './home-suggestions': { selectHomeSuggestions: () => [] },
  };
  const { TodayView } = platformModule<typeof import('../components/reed/today/today-view')>('components/reed/today/today-view.tsx', mocks);
  const root = createRoot(document.getElementById('root')!);
  const anchors: number[] = [];
  try {
    await act(async () => root.render(createElement(TodayView, {
      layout: { topInset: 140, bottomInset: 110, scrollY: { value: 0, get: () => 0 } as any,
        onHeroLayout(y) { anchors.push(y); } },
      disabled: false, displayName: 'Test', note: null, onAsk() {}, quickActions: [],
      history: { available: true, open() {} }, activity: { activeSession: false, hasTrainingHistory: false, timeZone: 'UTC' },
    })));
    const scroll = document.getElementById('root')!.firstElementChild!;
    const stack = scroll.firstElementChild!;
    const area = stack.children[1];
    const content = area.firstElementChild!;
    const slot = content.firstElementChild!;
    const place = (node: Element, y: number, height = 0) => hosts.get(node).onLayout({ nativeEvent: { layout: { y, height, x: 0, width: 150 } } });
    await act(async () => { place(stack, 140); place(area, 52); place(content, 30); place(slot, 0, 150); });
    assert.equal(anchors.at(-1), 297);
    await act(async () => place(area, 80));
    assert.equal(anchors.at(-1), 325);
  } finally {
    await act(async () => root.unmount()); dom.window.close();
  }
});
