import assert from 'node:assert/strict';
import test from 'node:test';
import {
  act,
  createElement,
  useImperativeHandle,
  useLayoutEffect,
  type ReactNode,
  type Ref,
} from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { reedTheme } from '../design/system';
import { platformModule } from './helpers/platform-module';

const dom = new JSDOM('<!doctype html><div id="root"></div>');
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  IS_REACT_ACT_ENVIRONMENT: true,
});

type NativeProps = {
  children?: ReactNode;
  ref?: Ref<unknown>;
  onPress?: () => void;
  onLayout?: () => void;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  disabled?: boolean;
};
function View({ children, ref, onLayout }: NativeProps) {
  useImperativeHandle(
    ref,
    () => ({
      measureInWindow: (callback: (...args: number[]) => void) =>
        callback(14, 232, 328, 60),
    }),
    [],
  );
  useLayoutEffect(() => {
    onLayout?.();
  }, [onLayout]);
  return createElement('div', null, children);
}
function Pressable({
  children,
  ref,
  onPress,
  accessibilityLabel,
  disabled,
}: NativeProps) {
  useImperativeHandle(
    ref,
    () => ({
      measureInWindow: (callback: (...args: number[]) => void) =>
        callback(18, 300, 44, 44),
    }),
    [],
  );
  return createElement(
    'button',
    { onClick: onPress, 'aria-label': accessibilityLabel, disabled },
    children,
  );
}
function Text({ children, accessibilityRole }: NativeProps) {
  return createElement('span', { role: accessibilityRole }, children);
}
function TextInput({
  ref,
  accessibilityLabel,
  value,
  onChangeText,
  onBlur,
  onSubmitEditing,
}: NativeProps & {
  value?: string;
  onChangeText?: (text: string) => void;
  onBlur?: () => void;
  onSubmitEditing?: () => void;
}) {
  useImperativeHandle(ref, () => ({ blur: () => onBlur?.() }), [onBlur]);
  // React DOM loads before JSDOM is installed, so it does not see input events; listen natively.
  return createElement('input', {
    'aria-label': accessibilityLabel,
    defaultValue: value,
    ref: (node: HTMLInputElement | null) => {
      if (!node) return;
      node.oninput = () => onChangeText?.(node.value);
      node.onkeydown = (event) => {
        if (event.key === 'Enter') onSubmitEditing?.();
      };
    },
  });
}

test('message reactions close optimistically, serialize saves, roll back failure', async () => {
  const calls: unknown[] = [];
  let reject!: (reason: Error) => void;
  let resolve!: () => void;
  let pending = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  const mutate = (args: unknown) => {
    calls.push(args);
    return pending;
  };
  const { MessageActions } = loadMessageActions(mutate);
  const root = createRoot(document.getElementById('root')!);
  const find = (label: string) =>
    [...document.querySelectorAll('button')].find(
      (button) => button.getAttribute('aria-label') === label,
    )!;
  const click = (label: string) =>
    act(async () => {
      find(label).click();
    });
  await act(async () =>
    root.render(
      createElement(MessageActions, {
        text: 'A reply',
        messageId: 'message',
        reaction: '❤️',
        children: createElement('p', null, 'A reply'),
      }),
    ),
  );
  assert.equal(find('Copy response'), undefined);
  await click('Change reaction ❤️');
  assert.ok(find('Copy response'));
  await click('React 💪');
  assert.ok(find('Change reaction 💪'));
  assert.equal(find('Close reactions'), undefined);
  assert.equal(find('Change reaction 💪').disabled, true);
  assert.deepEqual(calls, [{ messageId: 'message', reaction: '💪' }]);
  await act(async () => {
    reject(new Error('Save unavailable'));
  });
  assert.ok(find('Change reaction ❤️'));
  assert.match(
    document.querySelector('[role="alert"]')!.textContent!,
    /Could not save/,
  );

  pending = new Promise<void>((yes) => {
    resolve = yes;
  });
  await click('Change reaction ❤️');
  await click('React ❤️');
  assert.ok(find('Message actions'));
  await act(async () => {
    resolve();
  });
  assert.deepEqual(calls.at(-1), { messageId: 'message', reaction: null });
  await act(async () => root.unmount());
});

function loadMessageActions(mutate: (args: unknown) => Promise<void>) {
  return platformModule<
    typeof import('../components/reed/message-actions')
  >('components/reed/message-actions.tsx', {
    'react-native': {
      View,
      Pressable,
      TextInput,
      ScrollView: View,
      StyleSheet: { absoluteFill: {} },
      Platform: { OS: 'web' },
      useWindowDimensions: () => ({ width: 356, height: 771 }),
    },
    'react-native-reanimated': { __esModule: true, default: { View } },
    'react-native-gesture-handler': {
      Gesture: { Pan: () => new GestureBuilder() },
      GestureDetector: View,
    },
    '@gorhom/portal': { Portal: View },
    'react-native-safe-area-context': {
      useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
    },
    'convex/react': { useMutation: () => mutate },
    '@/convex/_generated/api': {
      api: {
        reed: { setMessageReaction: {} },
        reedEvalFlags: { flagMessage: {}, unflagMessage: {} },
      },
    },
    '@/components/ui/reed-sheet-input': { ReedSheetTextInput: TextInput },
    '@expo/vector-icons/Ionicons': { __esModule: true, default: () => null },
    'expo-clipboard': { setStringAsync: async () => {} },
    '@/components/ui/reed-text': { ReedText: Text },
    '@/design/provider': { useReedTheme: () => ({ theme: reedTheme }) },
    '@/design/motion': {
      getTapScaleStyle: () => ({}),
      reedMotion: {
        messageActions: {
          holdMs: 300,
          slideActivation: 8,
          enterScale: 0.96,
          copyFeedbackMs: 1200,
        },
      },
    },
    '@/design/use-entry-animation': { useEntryAnimation: () => ({}) },
    '@/design/haptics': { selection() {}, warning() {}, saved() {} },
    './presence/use-presence-activity': { usePresenceActivity: () => true },
    '@/lib/client-observability': {
      startClientWideEvent: () => ({ end() {}, fail() {} }),
    },
    [process.cwd() + '/lib/client-observability.ts']: {
      startClientWideEvent: () => ({ end() {}, fail() {} }),
    },
  });
}

class GestureBuilder {
  enabled() {
    return this;
  }
  activateAfterLongPress() {
    return this;
  }
  shouldCancelWhenOutside() {
    return this;
  }
  runOnJS() {
    return this;
  }
  onStart() {
    return this;
  }
  onUpdate() {
    return this;
  }
  onEnd() {
    return this;
  }
  onFinalize() {
    return this;
  }
}

test('Off in the action menu flags a reply, saves an optional note once, and can be removed', async () => {
  const calls: unknown[] = [];
  const mutate = async (args: unknown) => {
    calls.push(args);
  };
  const { MessageActions } = loadMessageActions(mutate);
  const root = createRoot(document.getElementById('root')!);
  const find = (label: string) =>
    [...document.querySelectorAll('button, input')].find(
      (element) => element.getAttribute('aria-label') === label,
    ) as HTMLButtonElement | HTMLInputElement | undefined;
  const click = (label: string) =>
    act(async () => {
      (find(label) as HTMLButtonElement).click();
    });
  await act(async () =>
    root.render(
      createElement(MessageActions, {
        text: 'A reply',
        messageId: 'message',
        children: createElement('p', null, 'A reply'),
      }),
    ),
  );
  await click('Message actions');
  await click('Mark reply as off');
  assert.deepEqual(calls, [{ assistantMessageId: 'message' }]);
  assert.equal(find('Marked off'), undefined, 'the menu closes to expose the editor');
  const input = find('What was off about this reply') as HTMLInputElement;
  assert.ok(input);

  await act(async () => {
    input.value = '  Too long, ask about sleep.  ';
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
  // Save blurs the field first; the note is still sent once.
  await click('Save note');
  assert.deepEqual(calls.at(-1), {
    assistantMessageId: 'message',
    note: 'Too long, ask about sleep.',
  });
  assert.equal(calls.length, 2);
  assert.equal(find('What was off about this reply'), undefined);
  await click('Message actions');
  assert.ok(find('Marked off: Too long, ask about sleep.'));

  // Tapping the mark again reopens the note; collapsing without changes sends nothing.
  await click('Marked off: Too long, ask about sleep.');
  assert.equal(
    (find('What was off about this reply') as HTMLInputElement).value,
    'Too long, ask about sleep.',
  );
  await click('Message actions');
  await click('Marked off: Too long, ask about sleep.');
  assert.equal(calls.length, 2);

  await click('Message actions');
  await click('Marked off: Too long, ask about sleep.');
  await click('Remove off mark');
  assert.deepEqual(calls.at(-1), { assistantMessageId: 'message' });
  assert.equal(calls.length, 3);
  await click('Message actions');
  assert.ok(find('Mark reply as off'));
  await act(async () => root.unmount());
});
