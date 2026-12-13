import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { platformModule } from './helpers/platform-module';
import type { RestCard } from '../components/workout/workout-surface.types';

const dom = new JSDOM('<!doctype html><div id="root"></div>');
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  IS_REACT_ACT_ENVIRONMENT: true,
});
const event = { end() {}, fail() {} };
const observability = { startClientWideEvent: () => event };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

test('rest owner schedules an extended deadline and cancels on pause and removal', async () => {
  const scheduled: number[] = [];
  const cleared: string[] = [];
  const { WorkoutRestEffects } = platformModule<typeof import('../components/workout/workout-rest-effects')>(
    'components/workout/workout-rest-effects.tsx',
    {
      'react-native': { Platform: { OS: 'ios' }, AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } },
      '@/design/haptics': { attention() {} },
      '@/design/sound-feedback': { useSoundPreference: () => ({ ready: true, enabled: true }) },
      '@/lib/client-observability': observability,
      [process.cwd() + '/lib/client-observability.ts']: observability,
      '@/lib/rest-timer-alerts': {
        ensureRestTimerAlertPermissionsAsync: async () => 'granted',
        playRestTimerCompletionCueAsync: async () => {},
      },
      '@/lib/rest-alert-definition': { restCompleteAlert: {} },
      '@/lib/background-alerts': {
        clearBackgroundAlertAsync: async (id: string | null) => {
          if (id) cleared.push(id);
        },
        scheduleBackgroundAlertAsync: async ({ fireAt }: { fireAt: number }) => {
          scheduled.push(Math.ceil((fireAt - Date.now()) / 1000));
          return { notificationId: String(scheduled.length), status: 'scheduled' };
        },
      },
    },
  );
  const root = createRoot(document.getElementById('root')!);
  const card = {
    durationSeconds: 15,
    remainingSeconds: 15,
    startedAt: Date.now(),
    isRunning: true,
    isComplete: false,
    exerciseName: 'Squat',
    nextSetNumber: 2,
    previousSetSummary: null,
    sessionExerciseId: 'exercise',
  } as RestCard;
  const render = (restCard: RestCard | null) =>
    act(async () => root.render(createElement(WorkoutRestEffects, { restCard, onPermissionDenied() {} })));
  await render(card);
  await render({ ...card, durationSeconds: 45, remainingSeconds: 45 });
  assert.deepEqual(scheduled, [15, 45]);
  await render({ ...card, isRunning: false });
  assert.deepEqual(cleared, ['1', '2']);
  await render(null);
  await act(async () => root.unmount());
});

test('muting a running rest timer replaces its notification without changing the deadline', async () => {
  let soundEnabled = true;
  const scheduled: { sound: string | null; fireAt: number }[] = [];
  const cleared: string[] = [];
  const onPermissionDenied = () => {};
  const { useRestBackgroundAlerts } = platformModule<typeof import('../components/workout/use-rest-background-alerts')>(
    'components/workout/use-rest-background-alerts.ts', {
      'react-native': { Platform: { OS: 'ios' }, AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } },
      '@/design/sound-feedback': { useSoundPreference: () => ({ ready: true, enabled: soundEnabled }) },
      '@/lib/rest-alert-definition': { restCompleteAlert: { sound: 'rest.wav' }, silentRestCompleteAlert: { sound: null } },
      '@/lib/client-observability': observability,
      [process.cwd() + '/lib/client-observability.ts']: observability,
      '@/lib/background-alerts': {
        clearBackgroundAlertAsync: async (id: string | null) => { if (id) cleared.push(id); },
        scheduleBackgroundAlertAsync: async ({ definition, fireAt }: { definition: { sound: string | null }; fireAt: number }) => {
          scheduled.push({ sound: definition.sound, fireAt });
          return { notificationId: String(scheduled.length), status: 'scheduled' };
        },
      },
    },
  );
  const restCard = { durationSeconds: 60, remainingSeconds: 60, startedAt: Date.now(), isRunning: true,
    isComplete: false, exerciseName: 'Test', nextSetNumber: 2, sessionExerciseId: 'exercise', previousSetSummary: null } as RestCard;
  function Rest() { useRestBackgroundAlerts({ cardMode: 'rest', restCard, onPermissionDenied }); return null; }
  const root = createRoot(document.getElementById('root')!);
  await act(async () => root.render(createElement(Rest)));
  soundEnabled = false;
  await act(async () => root.render(createElement(Rest)));
  assert.deepEqual(scheduled, [
    { sound: 'rest.wav', fireAt: restCard.startedAt! + 60_000 },
    { sound: null, fireAt: restCard.startedAt! + 60_000 },
  ]);
  assert.deepEqual(cleared, ['1']);
  await act(async () => root.unmount());
  assert.deepEqual(cleared, ['1', '2']);
});

test('speech discard rejects late transcripts; repeated stop transcribes once', async () => {
  const result = deferred<{ text: string }>();
  const texts: string[] = [];
  let transcriptions = 0;
  const recordingStates: boolean[] = [];
  const recorder = { id: 'synthetic-recorder', getStatus: () => ({ isRecording: true }) };
  const getToken = async () => 'test-token';
  const { useSpeechDraft } = platformModule<typeof import('../lib/speech/use-speech-draft')>(
    'lib/speech/use-speech-draft.ts', {
      '@clerk/expo': { useAuth: () => ({ getToken, userId: 'synthetic-account', isSignedIn: true }) },
      'react-native': { Platform: { OS: 'ios' }, AccessibilityInfo: { announceForAccessibility() {} }, AppState: { addEventListener: () => ({ remove() {} }) } },
      '@/design/sounds': { soundPolicy: { setRecording: (_owner: symbol, value: boolean) => recordingStates.push(value) } },
      'expo-audio': { RecordingPresets: { HIGH_QUALITY: {} }, useAudioRecorder: () => recorder, useAudioRecorderState: () => ({}) },
      './journal-storage': { createSpeechJournalStorage: () => ({ load: async () => null, save: async () => {}, retain: async (_id: string, audio: unknown) => audio, remove: async () => {} }) },
      './audio-recording': {
        startLocalSpeechRecording: async () => ({ id: 'capture', recorderId: recorder.id, startedAt: Date.now(), preparedUri: null }),
        stopLocalSpeechRecording: async () => ({ uri: 'test', durationMs: 1000, mimeType: 'audio/mp4' }),
      },
      './transcription-api': { transcribeLocalSpeechRecording: () => { transcriptions++; return result.promise; } },
    },
  );
  let voice!: ReturnType<typeof useSpeechDraft>;
  const onText = (text: string) => texts.push(text);
  function Voice() { voice = useSpeechDraft('chat', onText); return null; }
  const root = createRoot(document.getElementById('root')!);
  await act(async () => root.render(createElement(Voice)));
  await act(async () => { await Promise.all([voice.start(), voice.start()]); });
  await act(async () => { await Promise.all([voice.stop(), voice.stop()]); });
  assert.equal(transcriptions, 1);
  assert.deepEqual(recordingStates, [true, false]);
  assert.equal(await voice.reset(), false);
  await act(async () => voice.discard(voice.state.jobs[0].id));
  assert.equal(voice.state.status, 'idle');
  await act(async () => { result.resolve({ text: 'Obsolete draft' }); });
  assert.deepEqual(texts, []);
  assert.equal(voice.state.status, 'idle');
  await act(async () => root.unmount());
});

test('navigation cannot retain the active view when opening a historical session', async () => {
  const { useWorkoutNavigation } = await import('../components/workout/use-workout-navigation');
  let navigation!: ReturnType<typeof useWorkoutNavigation>;
  function Navigation() {
    navigation = useWorkoutNavigation();
    return null;
  }
  const root = createRoot(document.getElementById('root')!);
  await act(async () => root.render(createElement(Navigation)));
  await act(async () => navigation.openActive());
  await act(async () => navigation.showPage('exercise'));
  await act(async () => navigation.applyIntent({ kind: 'session', sessionId: 'past' }, true));
  assert.deepEqual(navigation.view, { kind: 'past-session', sessionId: 'past' });
  await act(async () => navigation.openHistory());
  assert.deepEqual(navigation.view, { kind: 'history' });
  await act(async () => navigation.applyIntent({ kind: 'start' }, false));
  assert.deepEqual(navigation.view, { kind: 'draft' });
  await act(async () => root.unmount());
});

test('production composer provider isolates meter updates from text subscribers', async () => {
  const React = await import('react');
  let changeLevel!: (value: number) => void;
  const attachments = {};
  const command = async () => {};
  const { ReedComposerDraftProvider, useSharedComposerDraft, useComposerVoiceLevel } = platformModule<
    typeof import('../components/reed/reed-composer-context')
  >('components/reed/reed-composer-context.tsx', {
    '@clerk/expo': { useAuth: () => ({ userId: 'synthetic-account' }) },
    './use-reed-attachments': { useReedAttachments: () => attachments },
    '@/lib/speech/use-speech-draft': {
      useSpeechDraft: () => {
        const [level, setLevel] = React.useState(0);
        changeLevel = setLevel;
        return {
          changeText: command,
          reset: command,
          retry: command,
          start: command,
          stop: command,
          state: { error: null, status: 'listening', voiceLevel: level },
        };
      },
    },
  });
  let textRenders = 0;
  let owner!: ReturnType<typeof useSharedComposerDraft>;
  function Editor() {
    owner = useSharedComposerDraft();
    textRenders++;
    return createElement('output', { id: 'draft' }, owner.seed.text);
  }
  function Meter() {
    const level = useComposerVoiceLevel();
    return createElement('output', { id: 'meter' }, level);
  }
  const root = createRoot(document.getElementById('root')!);
  await act(async () =>
    root.render(createElement(ReedComposerDraftProvider, null, createElement(Editor), createElement(Meter))),
  );
  const initialRenders = textRenders;
  await act(async () => changeLevel(0.8));
  assert.equal(document.getElementById('meter')?.textContent, '0.8');
  assert.equal(textRenders, initialRenders);
  await act(async () => owner.replace('Shared draft', 'typed'));
  assert.equal(document.getElementById('draft')?.textContent, 'Shared draft');
  await act(async () => root.unmount());
});

test('notification cancellation failures remain retryable through the channel owner', async () => {
  let shouldFail = true;
  const cancelled: string[] = [];
  const sdk = {
    AndroidImportance: { MAX: 5 },
    AndroidNotificationVisibility: { PUBLIC: 1 },
    SchedulableTriggerInputTypes: { TIME_INTERVAL: 'timeInterval' },
    getPermissionsAsync: async () => ({ granted: true }),
    setNotificationHandler() {},
    setNotificationChannelAsync: async () => {},
    scheduleNotificationAsync: async () => 'notification',
    cancelScheduledNotificationAsync: async (id: string) => {
      cancelled.push(id);
      if (shouldFail) throw new Error('Native cancellation failed');
    },
    dismissNotificationAsync: async () => {},
  };
  const alerts = platformModule<typeof import('../lib/background-alerts')>('lib/background-alerts.ts', {
    'react-native': { Platform: { OS: 'android' }, AppState: { currentState: 'background' } },
    'expo-notifications': sdk,
  });
  const definition = {
    androidChannelId: 'rest',
    androidChannelName: 'Rest',
    sound: 'default',
    buildContent: () => ({ title: 'Rest', body: 'Complete' }),
  };
  await alerts.scheduleBackgroundAlertAsync({ definition, payload: {}, fireAt: Date.now() + 60_000 });
  await assert.rejects(alerts.clearBackgroundAlertDefinitionAsync(definition));
  shouldFail = false;
  await alerts.clearBackgroundAlertDefinitionAsync(definition);
  assert.deepEqual(cancelled, ['notification', 'notification']);
});

test('foreground audio waits for the SDK seek promise before playing', async () => {
  const seek = deferred<void>();
  let plays = 0;
  const audio = platformModule<typeof import('../lib/foreground-audio')>('lib/foreground-audio.ts', {
    'react-native': { Platform: { OS: 'android' } },
    'expo-audio': {
      setAudioModeAsync: async () => {},
      createAudioPlayer: () => ({
        seekTo: () => seek.promise,
        play: () => {
          plays++;
        },
      }),
    },
  });
  const playing = audio.playForegroundSoundAsync(1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(plays, 0);
  seek.resolve();
  assert.equal(await playing, true);
  assert.equal(plays, 1);
});

test('activity stopwatch pauses into the duration field, resumes, refreshes on foreground and resets', async () => {
  const React = await import('react');
  const originalNow = Date.now;
  let now = 1000;
  let foreground!: (state: string) => void;
  const durations: number[] = [];
  const running: boolean[] = [];
  const { DurationStopwatch } = platformModule<typeof import('../components/workout/duration-stopwatch')>('components/workout/duration-stopwatch.tsx', {
    '@expo/vector-icons/Ionicons': { default: () => null, __esModule: true },
    '@/design/timer-preference': { useStartCountdownPreference: () => ({ seconds: 0 }) },
    '@/design/haptics': { toggle() {}, selection() {} },
    '@/components/ui/haptic-pressable': { HapticPressable: ({ children, onPress, accessibilityLabel }: { children: React.ReactNode; onPress: () => void; accessibilityLabel: string }) => React.createElement('button', { onClick: onPress, 'aria-label': accessibilityLabel }, children) },
    'react-native': {
      Platform: { OS: 'ios' },
      AppState: { addEventListener: (_: string, callback: typeof foreground) => { foreground = callback; return { remove() {} }; } },
      View: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
      Pressable: ({ children, onPress, accessibilityLabel }: { children: React.ReactNode; onPress: () => void; accessibilityLabel: string }) => React.createElement('button', { onClick: onPress, 'aria-label': accessibilityLabel }, children),
    },
    '@/components/ui/reed-text': { ReedText: ({ children }: { children: React.ReactNode }) => React.createElement('span', null, children) },
    '@/design/provider': { useReedTheme: () => ({ theme: { spacing: { xs: 8, sm: 12 }, radii: { sm: 12 }, colors: { surfaceRaised: '#222' } } }) },
    '@/design/motion': { getTapScaleStyle: () => ({}) },
  });
  Date.now = () => now;
  const root = createRoot(document.getElementById('root')!);
  const click = async (label: string) => act(async () => (document.querySelector(`[aria-label="${label}"]`) as HTMLButtonElement).click());
  try {
    await act(async () => root.render(createElement(DurationStopwatch, { onDuration: value => durations.push(value), onRunningChange: value => running.push(value) })));
    await click('Start activity timer');
    now = 16000;
    await act(async () => foreground('active'));
    assert.ok(document.body.textContent?.includes('0:15'));
    await click('Pause activity timer');
    now = 116000;
    await click('Resume activity timer');
    now = 121000;
    await click('Pause activity timer');
    assert.deepEqual(durations, [15, 20]);
    assert.deepEqual(running, [true, false, true, false]);
    await click('Reset activity timer');
    assert.equal(durations.at(-1), 0);
    assert.ok(document.body.textContent?.includes('0:00'));
  } finally {
    await act(async () => root.unmount());
    Date.now = originalNow;
  }
});

test('start countdown excludes preparation, supports three/five seconds and cancels on reset, background and unmount', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  let preference = 3;
  let foreground!: (state: string) => void;
  const starts: number[] = [];
  let cancelled = 0;
  const { useStartCountdown } = platformModule<typeof import('../components/workout/use-start-countdown')>('components/workout/use-start-countdown.ts', {
    '@/design/timer-preference': { useStartCountdownPreference: () => ({ seconds: preference }) },
    'react-native': { Platform: { OS: 'ios' }, AppState: { addEventListener: (_: string, callback: typeof foreground) => { foreground = callback; return { remove() {} }; } } },
  });
  let countdown!: ReturnType<typeof useStartCountdown>;
  function Timer() { countdown = useStartCountdown(at => starts.push(at), () => cancelled++); return null; }
  const root = createRoot(document.getElementById('root')!);
  const advance = async (ms: number) => act(async () => t.mock.timers.tick(ms));
  try {
    await act(async () => root.render(createElement(Timer)));
    await act(async () => countdown.start());
    assert.equal(countdown.remaining, 3);
    await advance(1000); assert.equal(countdown.remaining, 2);
    await advance(1000); assert.equal(countdown.remaining, 1);
    assert.deepEqual(starts, []);
    await advance(1000); assert.equal(countdown.remaining, null);
    assert.deepEqual(starts, [4000]);
    await act(async () => countdown.start());
    await act(async () => countdown.cancel());
    await advance(5000); assert.deepEqual(starts, [4000]);
    preference = 5;
    await act(async () => root.render(createElement(Timer)));
    await act(async () => countdown.start());
    assert.equal(countdown.remaining, 5);
    await advance(4000); assert.equal(countdown.remaining, 1);
    await act(async () => foreground('background'));
    await advance(1000); assert.deepEqual(starts, [4000]);
    assert.equal(cancelled, 2);
    preference = 0;
    await act(async () => root.render(createElement(Timer)));
    await act(async () => countdown.start());
    assert.equal(countdown.remaining, null);
    assert.deepEqual(starts, [4000, 14000]);
    preference = 3;
    await act(async () => root.render(createElement(Timer)));
    await act(async () => countdown.start());
    await act(async () => root.unmount());
    await advance(5000); assert.deepEqual(starts, [4000, 14000]);
  } finally {
    await act(async () => root.unmount());
  }
});

test('home mode waits for storage, latches initial history, and returns to today on a cold foreground', async () => {
  let focused = true;
  let cold = false;
  let foreground!: (state: string) => void;
  const writes: string[] = [];
  const { useHomeMode } = platformModule<typeof import('../components/reed/use-home-mode')>('components/reed/use-home-mode.ts', {
    'expo-router': { useIsFocused: () => focused },
    'convex/react': { useQuery: () => ({ wouldStartNewChapter: cold }) },
    'react-native': { AppState: { addEventListener: (_: string, callback: typeof foreground) => { foreground = callback; return { remove() {} }; } } },
    '@react-native-async-storage/async-storage': { default: { getItem: async () => null, setItem: async (_: string, value: string) => { writes.push(value); } }, __esModule: true },
    '@/components/home/use-five-minute-now': { useFiveMinuteNow: () => 0 },
  });
  let home!: ReturnType<typeof useHomeMode>;
  const messages = [{ id: 'old-note', createdAt: 10, isCoachNote: true, role: 'assistant', status: 'sent', text: 'Old note', source: 'typed' }] as import('../components/reed/reed.types').ReedMessage[];
  let keepPlace = false;
  function Home() { home = useHomeMode({ isLoadingMessages: false, messages, keepPlace }); return null; }
  const root = createRoot(document.getElementById('root')!);
  await act(async () => root.render(createElement(Home)));
  assert.equal(home.mode, 'chat');
  assert.ok(writes.includes('10'));
  cold = true;
  keepPlace = true;
  await act(async () => root.render(createElement(Home)));
  await act(async () => foreground('active'));
  assert.equal(home.mode, 'chat', 'a keyboard, draft, pending reply or history reader protects the current exchange');
  focused = false;
  await act(async () => root.render(createElement(Home)));
  focused = true;
  await act(async () => root.render(createElement(Home)));
  assert.equal(home.mode, 'chat');
  keepPlace = false;
  await act(async () => root.render(createElement(Home)));
  await act(async () => foreground('active'));
  assert.equal(home.mode, 'today');
  await act(async () => home.enterChat());
  assert.equal(home.mode, 'chat');
  focused = false;
  await act(async () => root.render(createElement(Home)));
  focused = true;
  await act(async () => root.render(createElement(Home)));
  assert.equal(home.mode, 'today');
  assert.equal(home.note?.id, 'old-note');
  await act(async () => home.openHistory());
  assert.equal(home.mode, 'chat');
  await act(async () => home.returnToOpening!());
  assert.equal(home.mode, 'today');
  assert.equal(home.note?.id, 'old-note', 'browsing history preserves the opening');
  messages.push({ ...messages[0], id: 'answered', role: 'user', isCoachNote: false, createdAt: 12 });
  await act(async () => root.render(createElement(Home)));
  assert.equal(home.mode, 'chat', 'a response elsewhere also reveals the ongoing exchange');
  assert.equal(home.returnToOpening, undefined);
  assert.equal(home.note, null, 'do not keep offering answers once the user has replied');
  assert.equal(home.followUp, null);
  await act(async () => root.unmount());
});
