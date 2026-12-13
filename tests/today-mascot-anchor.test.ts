import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import type { Id } from '../convex/_generated/dataModel';
import type { ReedMessage } from '../components/reed/reed.types';
import { reedTheme } from '../design/system';
import { platformModule } from './helpers/platform-module';

function renderOpening() {
  const dom = new JSDOM('<div id="root"></div>');
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const hosts = new WeakMap<Element, any>();
  const Host = (props: any) => createElement('div', { ref(node: HTMLDivElement | null) {
    if (!node) return;
    hosts.set(node, props);
    Object.assign(node, { measureInWindow() { throw new Error('presentation coordinates must not feed the layout anchor'); } });
    if (props.ref) props.ref.current = node;
  } }, props.children);
  const log = { title: '' };
  const mocks = {
    'react-native': { Pressable: Host, View: Host, StyleSheet: { create: (s: unknown) => s },
      useWindowDimensions: () => ({ width: 390, height: 844 }) },
    'react-native-reanimated': { __esModule: true, default: { View: Host, ScrollView: Host }, useAnimatedScrollHandler: (fn: unknown) => fn },
    '@expo/vector-icons/Ionicons': { __esModule: true, default: () => null },
    'expo-router': { router: { push() {} } },
    'convex/react': { useQuery: (_: string, args: unknown) => args !== 'skip' && log.title ? { presentation: { title: log.title } } : null },
    '@/convex/_generated/api': { api: { liveSessions: { getEndedTimeline: 'getEndedTimeline' } } },
    '@/components/home/app-routes': { appViewRoutes: { map: '/(app)/map' } },
    '@/design/provider': { useReedTheme: () => ({ theme: reedTheme }) },
    '@/design/motion': { getTapScaleStyle: () => ({}), reedMotion: { today: {} } },
    '@/design/use-entry-animation': { useEntryAnimation: () => ({}) },
    '@/components/ui/reed-text': { ReedText: Host },
    '@/components/home/use-five-minute-now': { useFiveMinuteNow: () => 1800000000000 },
    '@/components/home/pulse/use-pulse': { usePulse: () => null },
    '../mascot': { mascotSizes: { hero: 150, heroSmall: 112 } },
    '../reply-chip': { ReplyChip: ({ label }: { label: string }) => label },
    '../widgets/registry': { ReedWidgetView: () => 'Full widget' },
    '../reed.styles': { styles: { column: {} } },
    '../markdown-text': { MarkdownText: () => null, previewBlocks: (body: string) => ({ blocks: [body], cut: body.length > 260 }) },
    './use-greeting': { useGreeting: () => null },
    './today-cards': { TodayCardView: () => null },
    './use-today-cards': { useTodayCards: () => ({ cards: [], dismiss() {} }) },
    './home-suggestions': { selectHomeSuggestions: () => [] },
  };
  const { TodayView } = platformModule<typeof import('../components/reed/today/today-view')>('components/reed/today/today-view.tsx', mocks);
  const root = createRoot(document.getElementById('root')!);
  return { dom, hosts, root, TodayView, log };
}

test('Today stays centered when a late widget shrinks the hero area without resizing its contents', async () => {
  const { dom, hosts, root, TodayView } = renderOpening();
  const anchors: number[] = [];
  try {
    await act(async () => root.render(createElement(TodayView, {
      layout: { topInset: 140, bottomInset: 110, scrollY: { value: 0, get: () => 0 } as any,
        onHeroLayout(y) { anchors.push(y); } },
      displayName: 'Test', note: null, onOpenSession() {}, onAsk() {}, activity: { activeSession: false, hasTrainingHistory: false, timeZone: 'UTC' },
    })));
    const scroll = document.getElementById('root')!.firstElementChild!;
    const stack = scroll.firstElementChild!;
    const area = stack.children[0];
    const content = area.firstElementChild!;
    const slot = content.firstElementChild!;
    const place = (node: Element, y: number, height = 0) => hosts.get(node).onLayout({ nativeEvent: { layout: { y, height, x: 0, width: 150 } } });
    await act(async () => { place(area, 0, 540); place(content, 140, 260); place(slot, 0, 150); });
    assert.equal(anchors.at(-1), 355);
    // ResizeObserver reports only the area. The unchanged content has moved up 70px.
    await act(async () => place(area, 0, 400));
    assert.equal(anchors.at(-1), 285);
  } finally {
    await act(async () => root.unmount()); dom.window.close();
  }
});

test('the opening links to the live log, saves full cards for history and offers replies only on request', async () => {
  const { dom, root, hosts, log, TodayView } = renderOpening();
  const note: ReedMessage = {
    createdAt: 12, status: 'sent', source: 'typed', isCoachNote: true,
    id: 'check-in', role: 'assistant', text: 'Eight laps.', replies: ['Grip held up'],
    widget: { kind: 'session_summary', sessionId: 'w1' as Id<'liveSessions'> },
  };
  const opened: string[] = [];
  const render = (canSuggest: boolean, followUp = false) => act(async () => root.render(createElement(TodayView, {
    layout: { topInset: 80, bottomInset: 90, scrollY: { value: 0 } as any, onHeroLayout() {} },
    displayName: 'Test', note: followUp ? null : note,
    followUp: followUp ? { ...note, relatedSession: { sessionId: 'w1', endedAt: 12, startedAt: 1, exerciseCount: 1 } } : null,
    onOpenSession(id) { opened.push(id); }, onHistory() { opened.push('history'); }, onAsk() {},
    canSuggest, activity: { activeSession: false, hasTrainingHistory: true },
  })));
  const press = (label: string) => {
    const target = Array.from(document.querySelectorAll('div')).find(node => node.textContent === label && hosts.get(node)?.onPress);
    assert.ok(target, label);
    hosts.get(target).onPress();
  };
  try {
    log.title = 'Wakeboarding';
    await render(false);
    assert.match(document.body.textContent!, /Eight laps/);
    assert.doesNotMatch(document.body.textContent!, /Full widget|Grip held up/);
    press('Wakeboarding');
    press('Earlier messages');
    assert.deepEqual(opened, ['w1', 'history']);
    await render(true);
    assert.match(document.body.textContent!, /Grip held up/);
    log.title = 'Cable park';
    await render(false, true);
    assert.match(document.body.textContent!, /yesterday/);
    press('Cable park');
    assert.equal(opened.at(-1), 'w1');
    log.title = '';
    await render(false, true);
    assert.doesNotMatch(document.body.textContent!, /Cable park|yesterday/);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});
