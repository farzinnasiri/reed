import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { reedTheme, reedComposerMetrics as metrics } from '../design/system';
import type { ReedDraftAttachment, VoiceComposerState } from '../components/reed/reed.types';
import { useComposerLayout } from '../components/reed/use-composer-layout';
import { platformModule } from './helpers/platform-module';

type HostProps = Record<string, any>; // Native host props are captured, not reimplemented by the test.
function flatten(style: any): Record<string, any> {
  if (!style) return {};
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flatten));
  if (style.animated) return style.animated();
  return style;
}
function setup(reduced = false, fontScale = 1, maxCardHeight = Infinity, hasOpenSession = false, initialAttachments: ReedDraftAttachment[] = []) {
  const dom = new JSDOM('<div id="root"></div>');
  // React was imported before this DOM existed, so its input-event fallback uses these hooks.
  Object.assign(dom.window.HTMLElement.prototype, { attachEvent() {}, detachEvent() {} });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const hosts = new WeakMap<Element, HostProps>();
  const keyboardListeners = new Map<string, (event: any) => void>();
  const collapseAnimations: any[] = [];
  let input!: HostProps;
  let state!: { focus: (v: boolean) => void; voice: (v: VoiceComposerState) => void };
  const sends: string[] = []; const menus: unknown[] = []; let starts = 0; let stops = 0; let sessions = 0;
  const idle: VoiceComposerState = { status: 'idle', transcript: '', capture: 'idle', error: null, voiceLevel: 0, loaded: true, canStart: true, blocked: false, jobs: [] };
  function attach(node: HTMLElement | null, props: HostProps) {
    if (node) {
      hosts.set(node, props);
      if (node instanceof dom.window.HTMLTextAreaElement) Object.assign(node, { setSelection: (start: number, end: number) => node.setSelectionRange(start, end) });
      Object.assign(node, { measureInWindow: (read: (...values: number[]) => void) => read(0, 0, 360, 108) });
    }
    if (typeof props.ref === 'function') props.ref(node);
    else if (props.ref) props.ref.current = node;
  }
  function View(props: HostProps) {
    return createElement('div', { ref: (node: HTMLDivElement | null) => attach(node, props),
      'aria-hidden': props['aria-hidden'] }, props.children);
  }
  function Pressable(props: HostProps) {
    return createElement('button', { ref: (node: HTMLButtonElement | null) => attach(node, props),
      'aria-label': props.accessibilityLabel, disabled: props.disabled,
      onClick: () => props.onPress?.({ preventDefault() {} }) }, props.children);
  }
  function TextInput(props: HostProps) {
    input = props;
    return createElement('textarea', { ref: (node: HTMLTextAreaElement | null) => attach(node, props),
      value: props.value, onChange: (event: { target: { value: string } }) => props.onChangeText(event.target.value),
      onFocus: props.onFocus, onBlur: props.onBlur });
  }
  const shared = (initial: unknown) => {
    const ref = useRef({ current: initial, get() { return this.current; }, set(v: unknown) { this.current = v; } });
    return ref.current;
  };
  const mocks = {
    'react-native': { View, Pressable, TextInput, InputAccessoryView: View, Image: () => null, ScrollView: View,
      Keyboard: { addListener(name: string, listener: (event: any) => void) {
        keyboardListeners.set(name, listener);
        return { remove() { keyboardListeners.delete(name); } };
      }, scheduleLayoutAnimation(event: any) { collapseAnimations.push(event); } },
      LayoutAnimation: { configureNext(config: any) { collapseAnimations.push(config); } },
      Platform: { OS: 'ios' }, useWindowDimensions: () => ({ width: 390, height: 844, fontScale }),
      StyleSheet: { create: (styles: unknown) => styles } },
    'react-native-reanimated': { __esModule: true, default: { View },
      useSharedValue: shared, useAnimatedStyle: (animated: () => object) => ({ animated }),
      withTiming: (v: unknown) => v, withSpring: (v: unknown) => v,
      withSequence: (...v: unknown[]) => v.at(-1), interpolateColor: (_v: number, _r: number[], colors: string[]) => colors[0],
      ZoomIn: { duration() {} }, ZoomOut: { duration() {} } },
    '@/design/provider': { useReedTheme: () => ({ theme: reedTheme }) },
    '@/design/use-reed-reduced-motion': { useReedReducedMotion: () => reduced },
    '@/design/motion': { getTapScaleStyle: () => ({}), reedLayoutTransitions: {}, reedSprings: { pop: {} },
      reedReanimatedEasing: {}, reedMotion: { durations: { standard: 180, micro: 100 }, composer: { blurDelayMs: 0, editingMs: 125 } } },
    '@/design/haptics': { light() {} },
    '@/components/ui/reed-text': { ReedText: ({ children, ...props }: HostProps) => createElement('span', { ref(node: HTMLSpanElement | null) { if (node) hosts.set(node, props); } }, children) },
    '@/components/ui/haptic-pressable': { HapticPressable: Pressable },
    '@/components/ui/reed-sheet-input': { ReedSheetTextInput: TextInput },
    '@/components/ui/live-dot': { LiveDot: () => null },
    '@expo/vector-icons/Ionicons': { __esModule: true, default: () => null },
    'expo-linear-gradient': { LinearGradient: View },
    './use-composer-focus-retention': { restoreHiddenComposerAncestors() {}, useComposerFocusRetention() {} },
    './presence/composer-halo': { ComposerHalo: () => null },
    './voice-fold': { ActionGlyph: () => null, KeyboardGlyph: () => null, PendingRing: () => null,
      FoldStrokes: () => null, FOLD_TIMER_WIDTH: 48, useFoldGeometry: () => ({ place() {} }) },
  };
  const { ReedComposer } = platformModule<typeof import('../components/reed/reed-composer')>('components/reed/reed-composer.tsx', mocks);
  const { ReedDock } = platformModule<typeof import('../components/reed/reed-dock')>('components/reed/reed-dock.tsx', mocks);
  function Surface() {
    const [focused, focus] = useState(false);
    const [text, change] = useState('');
    const [voice, setVoice] = useState(idle);
    const inputRef = useRef(null);
    state = { focus, voice: setVoice };
    const layout = useComposerLayout(focused, text, initialAttachments.length, voice.capture);
    return createElement(ReedDock, { mode: layout.mode, keyboardLift: { get: () => 0 } as any,
      bottomPadding: 8, hasOpenSession, onHeightChange() {}, onOpenSession() { sessions++; },
      children: createElement(ReedComposer, { layout, maxCardHeight,
        attachments: { items: initialAttachments, preparing: false, error: null, remove() {} },
        draft: { seed: { revision: 0, text }, change, send(value) { sends.push(value); change(''); return true; } },
        inputRef,
        interaction: { focused, menuOpen: false, focus, openMenu(anchor) { menus.push(anchor); } },
        voice: { state: voice, start() { starts++; }, stop() { stops++; }, retry() {} },
      }),
    });
  }
  const root = createRoot(document.getElementById('root')!);
  const button = (label: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  return {
    mount: () => act(async () => root.render(createElement(Surface))),
    dispose: async () => { await act(async () => root.unmount()); dom.window.close(); },
    edit: (text: string) => act(async () => input.onChangeText(text)),
    focus: (v: boolean) => act(async () => state.focus(v)),
    voice: (v: VoiceComposerState) => act(async () => state.voice(v)),
    measureText: (height: number) => act(async () => input.onContentSizeChange({ nativeEvent: { contentSize: { height } } })),
    select: (start: number, end: number) => act(async () => {
      document.querySelector<HTMLTextAreaElement>('textarea')!.setSelectionRange(start, end);
      input.onSelectionChange({ nativeEvent: { selection: { start, end } } });
    }),
    editor: () => document.querySelector<HTMLTextAreaElement>('textarea')!,
    input: () => input, idle, button, sends, menus,
    halo: () => {
      const node = [...document.querySelectorAll('div')].find(node => {
        const style = flatten(hosts.get(node)?.style);
        return style.position === 'absolute' && style.top === 0 && style.left === 0 && 'opacity' in style;
      });
      assert.ok(node); return flatten(hosts.get(node)!.style);
    },
    host: (node: Element) => hosts.get(node)!,
    counts: () => ({ starts, stops, sessions }),
    hideKeyboard: () => act(async () => keyboardListeners.get('keyboardWillHide')?.({ duration: 250, easing: 'keyboard' })),
    collapseAnimations,
  };
}

test('the same native editor expands above the controls, preserves selection, and collapses after clearing', async () => {
  const h = setup(); await h.mount();
  try {
    const editor = h.editor();
    assert.equal(flatten(h.input().style).minHeight, metrics.inputLineHeight);
    assert.equal(h.input().scrollEnabled, true);
    assert.equal(h.input().lineBreakModeIOS, 'wordWrapping');
    assert.equal(h.input().submitBehavior, 'newline');
    await h.focus(true);
    assert.equal(h.editor(), editor);
    assert.equal(flatten(h.input().style).minHeight, metrics.inputLineHeight * metrics.inputExpandedMinLines + metrics.inputInset * 2);
    assert.equal(h.button('Workout options').disabled, true);
    assert.equal(h.button('Workout options').parentElement!.getAttribute('aria-hidden'), 'true');
    assert.equal(flatten(h.host(h.button('Workout options').parentElement!).style).width, 0);
    await h.edit('A long draft that stays editable while the composer expands.');
    editor.setSelectionRange(12, 18);
    await h.measureText(metrics.inputLineHeight * 3 + metrics.inputInset * 2);
    assert.equal(h.editor(), editor);
    assert.equal(editor.selectionStart, 12);
    assert.equal(editor.selectionEnd, 18);
    const plusFrame = h.button('More actions').parentElement!;
    const micFrame = h.button('Start voice mode').parentElement!;
    assert.equal(flatten(h.host(plusFrame).style).position, 'absolute');
    assert.equal(flatten(h.host(plusFrame).style).bottom, 0);
    assert.equal(flatten(h.host(micFrame).style).bottom, 0);
    await h.edit('');
    await h.focus(false);
    assert.equal(h.editor(), editor);
    assert.equal(flatten(h.input().style).minHeight, metrics.inputLineHeight);
    assert.equal(h.button('Workout options').disabled, false);
    await act(async () => { h.button('Workout options').click(); });
    assert.equal(h.counts().sessions, 1);
  } finally { await h.dispose(); }
});

test('native text minimum follows explicit lines and system scaling, with an eight-line cap', async () => {
  const h = setup(true, 2); await h.mount();
  try {
    await h.focus(true);
    assert.equal(flatten(h.input().style).minHeight, metrics.inputLineHeight * 2 * metrics.inputExpandedMinLines + metrics.inputInset * 2);
    await h.edit('One\nTwo\nThree');
    assert.equal(flatten(h.input().style).minHeight, metrics.inputLineHeight * 2 * 3 + metrics.inputInset * 2);
    await h.measureText(metrics.inputLineHeight * 2 * 20);
    assert.equal(flatten(h.input().style).maxHeight, metrics.inputLineHeight * 2 * metrics.inputMaxLines + metrics.inputInset * 2);
    assert.equal(h.input().scrollEnabled, true);
  } finally { await h.dispose(); }
});

test('Return grows the draft immediately and long wrapped drafts cap at eight lines without sending', async () => {
  const h = setup(); await h.mount();
  try {
    await h.focus(true);
    await h.edit('First line\nSecond line\nThird line');
    assert.equal(flatten(h.input().style).minHeight, metrics.inputLineHeight * 3 + metrics.inputInset * 2);
    assert.deepEqual(h.sends, []);
    await h.edit('Unbroken'.repeat(100));
    await h.measureText(metrics.inputLineHeight * 20);
    assert.equal(flatten(h.input().style).maxHeight, metrics.inputLineHeight * metrics.inputMaxLines + metrics.inputInset * 2);
    assert.equal(h.input().scrollEnabled, true);
    assert.equal(h.editor().value, 'Unbroken'.repeat(100));
    await act(async () => { h.button('Send message').click(); });
    assert.equal(h.sends.length, 1);
    assert.equal(h.editor().value, '');
  } finally { await h.dispose(); }
});

test('recording can switch into the expanded editor and back without replacing the input or sending', async () => {
  const h = setup(true); await h.mount();
  try {
    const editor = h.editor();
    await h.voice({ ...h.idle, status: 'listening', capture: 'recording' });
    assert.ok(h.button('Type while recording'));
    assert.equal(h.input().submitBehavior, 'newline');
    await act(async () => { h.button('Type while recording').click(); });
    assert.equal(h.editor(), editor);
    assert.equal(flatten(h.input().style).minHeight, metrics.inputLineHeight * metrics.inputExpandedMinLines + metrics.inputInset * 2);
    await h.edit('A note\nwhile recording');
    await act(async () => { h.button('Show full waveform').click(); });
    assert.equal(h.editor(), editor);
    assert.equal(flatten(h.input().style).minHeight, metrics.inputLineHeight);
    assert.deepEqual(h.sends, []);
    await act(async () => { h.button('Finish recording').click(); });
    assert.equal(h.counts().stops, 1);
    await h.voice(h.idle);
    assert.equal(h.editor().value, 'A note\nwhile recording');
  } finally { await h.dispose(); }
});

test('blur shows a resting draft and reopening restores the same editor and middle selection', async () => {
  const h = setup(); await h.mount();
  try {
    await h.focus(true);
    await h.edit('Before selected after');
    const editor = h.editor(); await h.select(7, 15);
    await h.focus(false);
    assert.equal(h.button('Workout options').disabled, false);
    assert.ok(flatten(h.host(h.button('Workout options').parentElement!).style).width > 0);
    assert.ok(h.button('Continue editing draft'));
    // Simulate a hidden native editor losing its visual selection during a resize.
    editor.setSelectionRange(0, 0);
    await act(async () => h.button('Continue editing draft').click());
    assert.equal(h.editor(), editor);
    assert.equal(editor.selectionStart, 7);
    assert.equal(editor.selectionEnd, 15);
    assert.deepEqual(h.sends, []);
  } finally { await h.dispose(); }
});

test('available card height limits a pasted draft without truncating its value', async () => {
  const h = setup(false, 1, 168); await h.mount();
  try {
    await h.focus(true);
    const text = Array.from({ length: 40 }, (_, i) => `Line ${i}`).join('\n');
    await h.edit(text);
    await h.measureText(1000);
    assert.equal(flatten(h.input().style).minHeight, 104);
    assert.equal(h.editor().value, text);
    assert.equal(h.input().scrollEnabled, true);
    await h.edit('');
    assert.equal(flatten(h.input().style).minHeight, 32);
  } finally { await h.dispose(); }
});

test('the live workout button also releases its whole slot while editing', async () => {
  const h = setup(false, 1, Infinity, true); await h.mount();
  try {
    const button = h.button('Workout options, resume available');
    assert.ok(flatten(h.host(button.parentElement!).style).width > metrics.sessionRest);
    await h.focus(true);
    assert.equal(flatten(h.host(button.parentElement!).style).width, 0);
    assert.equal(button.disabled, true);
    await h.focus(false);
    assert.equal(button.disabled, false);
  } finally { await h.dispose(); }
});

test('native wrapped text can grow without waiting for a content-size event on an unchanged fixed viewport', async () => {
  const h = setup(); await h.mount();
  try {
    await h.focus(true);
    await h.edit('An unbroken draft that wraps naturally '.repeat(20));
    const inputStyle = flatten(h.input().style);
    assert.equal(inputStyle.height, undefined, 'a fixed native height prevents intrinsic multiline measurement');
    assert.ok(inputStyle.maxHeight > inputStyle.minHeight);
    assert.equal(flatten(h.host(h.editor().parentElement!.parentElement!).style).height, undefined,
      'the parent must also allow intrinsic growth');
    assert.equal(h.input().inputAccessoryViewID, undefined, 'no empty accessory that can reserve keyboard safe-area space');
    assert.equal(h.input().blurOnSubmit, false);
    assert.equal(h.input().submitBehavior, 'newline');
    await h.edit('First\nSecond\n');
    assert.equal(h.editor().value, 'First\nSecond\n');
    assert.deepEqual(h.sends, []);
  } finally { await h.dispose(); }
});

test('native blur extinguishes the composer halo before any collapse or keyboard layout change', async () => {
  const h = setup(); await h.mount();
  try {
    await act(async () => h.input().onFocus());
    assert.ok(h.halo().opacity > 0);
    await act(async () => h.input().onBlur());
    assert.equal(h.halo().opacity, 0, 'no fading halo may be resized onto the collapsed composer');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  } finally { await h.dispose(); }
});

test('empty native collapse uses the keyboard event and immediately releases focus and glow', async () => {
  const h = setup(); await h.mount();
  try {
    await act(async () => h.input().onFocus());
    assert.equal(h.button('Workout options').disabled, true);
    await h.hideKeyboard();
    assert.deepEqual(h.collapseAnimations, [{ duration: 250, easing: 'keyboard' }]);
    assert.equal(h.halo().opacity, 0);
    assert.equal(h.button('Workout options').disabled, false);
    await act(async () => h.input().onFocus());
    assert.equal(h.button('Workout options').disabled, true);
    assert.ok(h.halo().opacity > 0);
  } finally { await h.dispose(); }
});

test('dismissing a populated draft uses the keyboard curve and restores workout access', async () => {
  const h = setup(); await h.mount();
  try {
    await act(async () => h.input().onFocus());
    await h.edit('Keep this draft');
    const editor = h.editor(); editor.setSelectionRange(5, 9);
    await h.hideKeyboard();
    assert.deepEqual(h.collapseAnimations, [{ duration: 250, easing: 'keyboard' }]);
    assert.equal(h.halo().opacity, 0);
    assert.equal(h.button('Workout options').disabled, false);
    assert.ok(h.button('Continue editing draft'));
    assert.equal(editor.selectionStart, 5);
    assert.equal(editor.selectionEnd, 9);
  } finally { await h.dispose(); }
});

test('a long resting draft shows one ellipsized preview while preserving every line for Send', async () => {
  const h = setup(); await h.mount();
  try {
    await h.focus(true);
    const text = ('First paragraph\nSecond paragraph\n').repeat(12);
    await h.edit(text);
    await h.focus(false);
    const preview = h.button('Continue editing draft');
    const label = preview.querySelector('span')!;
    assert.equal(h.host(label).numberOfLines, 1);
    assert.equal(h.host(label).ellipsizeMode, 'tail');
    assert.equal(label.textContent, text.replace(/\s+/g, ' ').trim());
    assert.equal(h.editor().value, text);
    assert.equal(flatten(h.host(preview.parentElement!).style).height, metrics.control);
    assert.equal(h.input().accessible, false);
    assert.equal(h.input().tabIndex, -1);
    assert.equal(h.button('Workout options').disabled, false);
    assert.ok(h.button('Start voice mode'));
    await act(async () => h.button('Send message').click());
    assert.deepEqual(h.sends, [text]);
    assert.equal(h.editor().value, '');
    assert.equal(h.button('Workout options').disabled, false);
    assert.notEqual(document.activeElement, h.editor(), 'sending a resting draft must leave the keyboard closed');
  } finally { await h.dispose(); }
});

test('an attachment-only resting draft opens the editor to review its photos', async () => {
  const h = setup(false, 1, Infinity, false, [{ id: 'photo', name: 'Workout photo', uri: 'file:///photo.jpg', status: 'ready' }]);
  await h.mount();
  try {
    const preview = h.button('Continue editing draft');
    assert.equal(preview.textContent, '1 photo attached');
    assert.equal(h.button('Workout options').disabled, false);
    assert.ok(h.button('Send message'));
    assert.equal(document.querySelector('button[aria-label="Remove Workout photo"]'), null);
    await act(async () => preview.click());
    assert.equal(h.input().accessible, true);
    assert.equal(h.button('Workout options').disabled, true);
    assert.ok(h.button('Remove Workout photo'));
  } finally { await h.dispose(); }
});

test('a whitespace-only resting draft does not invent photo attachments', async () => {
  const h = setup(); await h.mount();
  try {
    await h.edit('\n  \n');
    assert.equal(h.button('Continue editing draft').textContent, 'Draft message');
    assert.equal(document.querySelector('button[aria-label="Send message"]'), null);
    assert.equal(h.editor().value, '\n  \n');
  } finally { await h.dispose(); }
});

test('dictation, preview and editing share one multiline editor and one visibility owner', async () => {
  const h = setup(); await h.mount();
  try {
    const editor = h.editor();
    const frame = () => h.host(editor.parentElement!);
    const text = 'First line\n\nAfter a blank line\n';
    assert.equal(h.input().submitBehavior, 'newline');
    assert.equal(h.input().blurOnSubmit, false);
    assert.equal(h.input().lineBreakModeIOS, 'wordWrapping');
    await h.voice({ ...h.idle, status: 'listening', capture: 'recording' });
    assert.equal(flatten(frame().style).opacity, 0);
    await h.voice(h.idle);
    await h.focus(true);
    await h.edit(text);
    await h.focus(false);
    assert.equal(flatten(frame().style).opacity, 0);
    assert.equal(frame().style.some((part: HostProps) => part?.animated), false,
      'Reanimated would override the static opacity hiding the editor behind its preview');
    await act(async () => h.button('Continue editing draft').click());
    assert.equal(h.editor(), editor);
    assert.equal(editor.value, text);
    assert.notEqual(flatten(frame().style).opacity, 0);
    assert.deepEqual(h.sends, []);
  } finally { await h.dispose(); }
});
