import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { platformModule } from './helpers/platform-module';
import type { SpeechJournal } from '../lib/speech/dictation-session';

const dom = new JSDOM('<div id="root"></div>');
Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: unknown) => void; const promise = new Promise<T>((r, j) => { resolve = r; reject = j; }); return { promise, resolve, reject }; }
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(r => setImmediate(r)); };
function setup() {
  let owner = 'a'; let duration = 0; let starts = 0; let stops = 0; let terminal: ((status: unknown) => void) | undefined;
  let appState: ((state: string) => void) | undefined;
  let failStart = false; let denied = false; let metering = -25; let meterTick = 0; const cleared: string[] = [];
  const pending: ReturnType<typeof deferred<{ text: string }>>[] = [];
  const journals = new Map<string, SpeechJournal>();
  const removed: string[] = []; const announcements: string[] = [];
  const recorder = { id: 'recorder', getStatus: () => ({ isRecording: true }) };
  const getToken = async () => `synthetic-${owner}`;
  const speech = platformModule<typeof import('../lib/speech/use-speech-draft')>('lib/speech/use-speech-draft.ts', {
    '@clerk/expo': { useAuth: () => ({ userId: owner, isSignedIn: !!owner, getToken }) },
    '@/design/sounds': { soundPolicy: { setRecording() {} } },
    'react-native': { Platform: { OS: 'ios' }, AccessibilityInfo: { announceForAccessibility: (text: string) => announcements.push(text) }, AppState: { addEventListener: (_name: string, callback: (state: string) => void) => { appState = callback; return { remove() {} }; } } },
    'expo-audio': { RecordingPresets: { HIGH_QUALITY: {} }, useAudioRecorder: (_options: unknown, callback: (event: unknown) => void) => { terminal = callback; return recorder; }, useAudioRecorderState: () => ({ metering, durationMillis: meterTick++ }) },
    './audio-recording': {
      startLocalSpeechRecording: async (_recorder: unknown, id: string) => {
        starts++; if (denied) throw Object.assign(new Error('Handled by permissions'), { code: 'permission_denied' });
        if (failStart) throw new Error('Synthetic prepare failure');
        return { id, recorderId: recorder.id, startedAt: Date.now() - duration, preparedUri: null };
      },
      stopLocalSpeechRecording: async (_recorder: unknown, capture: { id: string }) => { stops++; return { uri: capture.id, durationMs: 1000, mimeType: 'audio/mp4' }; },
      clearLocalSpeechRecording: async (audio: { uri: string }) => { cleared.push(audio.uri); },
    },
    './journal-storage': { createSpeechJournalStorage: (account: string, destination: string) => ({
      load: async () => structuredClone(journals.get(`${account}:${destination}`) ?? null),
      save: async (journal: SpeechJournal) => { journals.set(`${account}:${destination}`, structuredClone(journal)); },
      retain: async (_id: string, audio: unknown) => audio,
      remove: async (audio: { uri: string }) => { removed.push(audio.uri); },
    }) },
    './transcription-api': { transcribeLocalSpeechRecording: () => { const result = deferred<{ text: string }>(); pending.push(result); return result.promise; } },
  });
  let voice!: ReturnType<typeof speech.useSpeechDraft>; let text = '';
  const receive = (value: string) => { text = value; };
  function Voice() { voice = speech.useSpeechDraft('chat', () => {}, { destinationId: 'composer', onDraftChange: receive }); return null; }
  const root = createRoot(document.getElementById('root')!);
  return { root, Voice, voice: () => voice, pending, journals, removed, announcements, getText: () => text,
    setOwner(value: string) { owner = value; }, setMetering(value: number) { metering = value; }, cleared, setDuration(value: number) { duration = value; }, failStart() { failStart = true; }, deny() { denied = true; },
    counts: () => ({ starts, stops }), terminal: () => terminal?.({ id: recorder.id, isFinished: true, hasError: false, url: null }),
    foreground: () => appState?.('active'), background: () => appState?.('background') };
}

test('new captures and typing survive older jobs; sign-out isolates late results and reopening recovers the old destination', async () => {
  const h = setup(); await act(async () => h.root.render(createElement(h.Voice)));
  await act(async () => h.voice().start()); await act(async () => h.voice().stop());
  await act(async () => h.voice().start());
  assert.equal(h.voice().state.capture, 'recording'); assert.equal(h.voice().state.jobs.length, 1);
  await act(async () => h.voice().changeText('typing during clip two'));
  await act(async () => h.voice().stop());
  await act(async () => { h.pending[1].resolve({ text: 'second' }); await settle(); });
  assert.equal(h.getText(), 'typing during clip two'); assert.equal(h.voice().canSend(), false);
  h.setOwner('b'); await act(async () => h.root.render(createElement(h.Voice)));
  await act(async () => { h.pending[0].resolve({ text: 'late first' }); await settle(); });
  assert.equal(h.getText(), ''); assert.equal(h.voice().state.jobs.length, 0);
  h.setOwner('a'); await act(async () => h.root.render(createElement(h.Voice)));
  assert.equal(h.voice().state.jobs.length, 2);
  await act(async () => { h.pending[2].resolve({ text: 'first' }); await settle(); });
  assert.equal(h.getText(), 'typing during clip two first second');
  assert.equal(h.voice().canSend(), true); await act(async () => h.root.unmount());
});
test('final deadline and duplicate native completion events finalize exactly once, without starting or sending again', async () => {
  const h = setup(); h.setDuration(630_001);
  await act(async () => h.root.render(createElement(h.Voice))); await act(async () => h.voice().start());
  await act(async () => { h.foreground(); h.terminal(); h.foreground(); await settle(); });
  assert.deepEqual(h.counts(), { starts: 1, stops: 1 }); assert.equal(h.voice().state.jobs.length, 1);
  assert.equal(h.voice().state.capture, 'idle'); assert.equal(h.getText(), '');
  assert.equal(h.voice().canSend(), false); await act(async () => h.root.unmount());
});
test('warning thresholds announce once despite repeated reconciliation, and background preserves capture', async () => {
  const h = setup(); h.setDuration(300_001);
  await act(async () => h.root.render(createElement(h.Voice))); await act(async () => h.voice().start());
  await act(async () => { h.foreground(); await settle(); });
  await act(async () => { h.foreground(); await settle(); });
  assert.equal(h.announcements.filter(text => text.startsWith('Five minutes')).length, 1);
  await act(async () => { h.background(); await settle(); });
  assert.equal(h.counts().stops, 1); assert.equal(h.voice().state.jobs.length, 1);
  await act(async () => h.root.unmount()); await settle();
  assert.equal(h.journals.get('a:composer')!.jobs[0].status, 'queued');
  assert.deepEqual(h.removed, []);
});
test('a failed second microphone start keeps the first failed job and its audio', async () => {
  const h = setup(); await act(async () => h.root.render(createElement(h.Voice)));
  await act(async () => h.voice().start()); await act(async () => h.voice().stop());
  // Cancellation retains the first clip as queued for recovery, not as discarded audio.
  h.failStart(); await act(async () => h.voice().start());
  assert.equal(h.voice().state.jobs.length, 1); assert.deepEqual(h.removed, []);
  await act(async () => h.root.unmount());
});

test('handled microphone denial/cancellation quietly returns to typing and foreground never restarts it', async () => {
  const h = setup(); h.deny(); await act(async () => h.root.render(createElement(h.Voice)));
  await act(async () => h.voice().start());
  assert.equal(h.voice().state.capture, 'idle'); assert.equal(h.voice().state.error, null);
  assert.deepEqual(h.counts(), { starts: 1, stops: 0 });
  await act(async () => h.voice().changeText('still editable'));
  await act(async () => { h.foreground(); await settle(); });
  assert.equal(h.getText(), 'still editable'); assert.deepEqual(h.counts(), { starts: 1, stops: 0 });
  await act(async () => h.root.unmount());
});

test('5:00 and final 30-second warning announce once each while countdown updates, then finalize once', async t => {
  const h = setup(); const originalNow = Date.now; const base = Date.now(); let elapsed = 0;
  Date.now = () => base + elapsed; t.after(() => { Date.now = originalNow; });
  await act(async () => h.root.render(createElement(h.Voice))); await act(async () => h.voice().start());
  elapsed = 300_001; await act(async () => { h.foreground(); await settle(); });
  await act(async () => { h.foreground(); await settle(); });
  elapsed = 600_001; await act(async () => { h.foreground(); await settle(); });
  elapsed = 610_001; await act(async () => { h.foreground(); await settle(); });
  assert.equal(h.voice().state.warning, 'ending'); assert.equal(Math.ceil(h.voice().state.remainingMs / 1000), 20);
  assert.equal(h.announcements.filter(text => text.startsWith('Five minutes')).length, 1);
  assert.equal(h.announcements.filter(text => text.startsWith('Recording ends')).length, 1);
  elapsed = 630_001; await act(async () => { h.foreground(); h.terminal(); await settle(); });
  assert.deepEqual(h.counts(), { starts: 1, stops: 1 }); assert.equal(h.getText(), '');
  await act(async () => h.root.unmount());
});

test('a late completion from the previous recorder session cannot stop a new live capture', async () => {
  const h = setup(); await act(async () => h.root.render(createElement(h.Voice)));
  await act(async () => h.voice().start()); await act(async () => h.voice().stop());
  await act(async () => h.voice().start());
  await act(async () => { h.terminal(); await settle(); });
  assert.equal(h.voice().state.capture, 'recording'); assert.deepEqual(h.counts(), { starts: 2, stops: 1 });
  await act(async () => h.voice().stop()); assert.deepEqual(h.counts(), { starts: 2, stops: 2 });
  await act(async () => h.root.unmount());
});
test('retrying all unresolved voice retries every failed clip once and appends in recording order', async () => {
  const h = setup(); await act(async () => h.root.render(createElement(h.Voice)));
  await act(async () => h.voice().start()); await act(async () => h.voice().stop());
  await act(async () => h.voice().start()); await act(async () => h.voice().stop());
  await act(async () => { h.pending[1].reject(new Error('synthetic')); h.pending[0].reject(new Error('synthetic')); await settle(); });
  assert.deepEqual(h.voice().state.jobs.map(job => job.status), ['failed', 'failed']);
  await act(async () => h.voice().changeText('typed'));
  await act(async () => { await h.voice().retryUnresolved(); await settle(); });
  assert.equal(h.pending.length, 4);
  await act(async () => { h.pending[3].resolve({ text: 'second' }); h.pending[2].resolve({ text: 'first' }); await settle(); });
  assert.equal(h.getText(), 'typed first second');
  assert.equal(h.voice().state.jobs.length, 0);
  await act(async () => { await h.voice().retryUnresolved(); await settle(); });
  assert.equal(h.pending.length, 4); assert.equal(h.getText(), 'typed first second');
  await act(async () => h.root.unmount());
});
test('a recording that never rises above room level is dropped without an upload or a failure', async () => {
  const h = setup(); h.setMetering(-58);
  await act(async () => h.root.render(createElement(h.Voice)));
  await act(async () => h.voice().start());
  // Each draft change re-renders, so the meter is sampled like the 80 ms recorder poll.
  for (let i = 0; i < 8; i++) await act(async () => h.voice().changeText(`typing ${i}`));
  await act(async () => { await h.voice().stop(); await settle(); });
  assert.equal(h.pending.length, 0);
  assert.equal(h.voice().state.jobs.length, 0);
  assert.equal(h.voice().state.silentClips, 1);
  assert.equal(h.cleared.length, 1);
  assert.equal(h.voice().state.status, 'idle');
  await act(async () => h.root.unmount());
});
test('speech above room level is still uploaded', async () => {
  const h = setup(); h.setMetering(-20);
  await act(async () => h.root.render(createElement(h.Voice)));
  await act(async () => h.voice().start());
  for (let i = 0; i < 8; i++) await act(async () => h.voice().changeText(`typing ${i}`));
  await act(async () => { await h.voice().stop(); await settle(); });
  assert.equal(h.pending.length, 1); assert.equal(h.voice().state.silentClips, 0);
  await act(async () => h.root.unmount());
});
