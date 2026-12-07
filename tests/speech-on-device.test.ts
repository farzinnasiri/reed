import assert from 'node:assert/strict';
import test from 'node:test';
import { platformModule } from './helpers/platform-module';
import type { ReedSpeechNative } from '../modules/reed-speech';

const recording = { uri: 'file:///saved/clip.m4a', mimeType: 'audio/mp4', durationMs: 1200 };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}
const nativeError = (code: string, message = 'PRIVATE PLATFORM ERROR') => Object.assign(new Error(message), { code });
function setup(options: { platform?: string; native?: ReedSpeechNative | null; deadline?: number; infoSize?: number } = {}) {
  const events: Record<string, unknown>[] = [];
  const failures: { code: unknown; attrs: Record<string, unknown> }[] = [];
  const api = platformModule<typeof import('../lib/speech/transcription-api')>('lib/speech/transcription-api.ts', {
    'react-native': { Platform: { OS: options.platform ?? 'ios' } },
    '@/modules/reed-speech': options.native ?? null,
    '@/lib/client-observability': { startClientWideEvent: (_name: string, attrs: Record<string, unknown>) => {
      events.push(attrs);
      return { set() {}, end: (final: Record<string, unknown> = {}) => events.push(final), fail: (_e: unknown, _slug: string, final: Record<string, unknown>) => failures.push({ code: final['speech.error_code'], attrs: final }) };
    } },
    './limits': { SPEECH_JOB_DEADLINE_MS: options.deadline ?? 2000, MAX_SPEECH_BYTES: 1000, speechExtension: () => 'm4a' },
    'expo-file-system/legacy': {
      getInfoAsync: async () => ({ exists: true, isDirectory: false, size: options.infoSize ?? 100 }),
      createUploadTask: () => { assert.fail('Audio must never be uploaded'); },
    },
  });
  const run = (signal?: AbortSignal, actor: 'chat' | 'session_notes' | 'onboarding_notes' = 'chat') =>
    api.transcribeLocalSpeechRecording({ actor, recording, signal });
  return { run, events, failures };
}
const realFetch = globalThis.fetch;
test.beforeEach(() => { globalThis.fetch = () => { throw new Error('Dictation must never use the network'); }; });
test.afterEach(() => { globalThis.fetch = realFetch; });

for (const [platform, engine] of [['ios', 'apple_on_device'], ['android', 'android_on_device']] as const) {
  test(`${platform} transcribes every dictation destination on the device`, async () => {
    const seen: string[] = [];
    const h = setup({ platform, native: {
      transcribe: async (_id, uri) => { seen.push(uri); return '  Squat 80 kilos, five reps.  '; },
      cancel: async () => { assert.fail('Completed recognition must not be canceled'); },
    } });
    for (const actor of ['chat', 'session_notes', 'onboarding_notes'] as const) {
      assert.deepEqual(await h.run(undefined, actor), { text: 'Squat 80 kilos, five reps.' });
    }
    assert.deepEqual(seen, [recording.uri, recording.uri, recording.uri]);
    assert.ok(h.events.filter(event => 'speech.actor' in event).every(event => event['speech.engine'] === engine));
  });
}

test('web never reaches a recognizer and explains calmly that dictation is unavailable', async () => {
  const h = setup({ platform: 'web', native: {
    transcribe: async () => { assert.fail('Recognition on web'); }, cancel: async () => {},
  } });
  await assert.rejects(h.run(), error => {
    assert.equal((error as { code: string }).code, 'unavailable');
    assert.equal((error as Error).message, "On-device dictation isn't available on this device.");
    assert.equal((error as { retryable: boolean }).retryable, false);
    return true;
  });
});

test('a client without the native module reports on-device dictation as unavailable', async () => {
  const h = setup({ platform: 'android', native: null });
  await assert.rejects(h.run(), error => (error as { code: string }).code === 'unavailable'
    && (error as Error).message === "On-device dictation isn't available on this device.");
});

test('native codes map to authored copy; platform messages never reach the user', async () => {
  const cases: [unknown, string, boolean, string][] = [
    [nativeError('ERR_LOCAL_SPEECH_UNAVAILABLE'), 'unavailable', false, "On-device dictation isn't available on this device."],
    [nativeError('ERR_LOCAL_SPEECH_EMPTY'), 'empty_transcript', false, 'No speech was detected.'],
    [nativeError('ERR_LOCAL_SPEECH_MODEL_DOWNLOADING'), 'model_downloading', true, 'Your phone is getting its speech model ready. Retry this clip in a minute.'],
    [nativeError('ERR_LOCAL_SPEECH_BUSY'), 'busy', true, 'On-device dictation is busy. Retry this clip.'],
    [new Error('PRIVATE PLATFORM ERROR'), 'transcription_failed', true, 'Could not transcribe this clip. Retry or discard it.'],
  ];
  for (const [thrown, code, retryable, message] of cases) {
    const h = setup({ native: { transcribe: async () => { throw thrown; }, cancel: async () => {} } });
    await assert.rejects(h.run(), error => {
      assert.equal((error as { code: string }).code, code);
      assert.equal((error as { retryable: boolean }).retryable, retryable);
      assert.equal((error as Error).message, message);
      assert.equal((error as { userMessage: string }).userMessage, message);
      return true;
    });
    assert.equal(h.failures[0].code, code);
  }
});

test('blank recognizer output counts as no speech', async () => {
  const h = setup({ native: { transcribe: async () => '   ', cancel: async () => {} } });
  await assert.rejects(h.run(), error => (error as { code: string }).code === 'empty_transcript');
});

test('aborting one request cancels only that attempt and ignores late native results', async () => {
  const first = deferred<string>(); const second = deferred<string>();
  const ids: string[] = []; const canceled: string[] = [];
  const h = setup({ native: {
    transcribe: (id) => { ids.push(id); return ids.length === 1 ? first.promise : second.promise; },
    cancel: async id => { canceled.push(id); },
  } });
  const controller = new AbortController();
  const one = h.run(controller.signal);
  const checked = assert.rejects(one, error => (error as { code: string }).code === 'canceled');
  const two = h.run();
  // Both requests validate their saved files before entering native recognition.
  for (let i = 0; i < 10 && ids.length < 2; i++) await new Promise(resolve => setImmediate(resolve));
  controller.abort();
  await checked;
  assert.equal(ids.length, 2);
  assert.notEqual(ids[0], ids[1]);
  assert.deepEqual(canceled, [ids[0]]);
  first.resolve('Stale transcript'); second.resolve('Current transcript');
  assert.equal((await two).text, 'Current transcript');
});

test('a recognizer that never settles is canceled at the deadline; a retry gets a fresh native id', async () => {
  const late = deferred<string>(); const ids: string[] = []; const canceled: string[] = [];
  const h = setup({ deadline: 10, native: {
    transcribe: id => { ids.push(id); return ids.length === 1 ? late.promise : Promise.resolve('Retry transcript'); },
    cancel: async id => { canceled.push(id); },
  } });
  await assert.rejects(h.run(), error => (error as { code: string }).code === 'deadline' && (error as { retryable: boolean }).retryable);
  assert.deepEqual(canceled, [ids[0]]);
  late.resolve('Late local transcript');
  assert.equal((await h.run()).text, 'Retry transcript');
  assert.notEqual(ids[0], ids[1]);
});

test('already-aborted jobs never start recognition', async () => {
  const h = setup({ native: { transcribe: async () => { assert.fail('Canceled recognition started'); }, cancel: async () => {} } });
  const controller = new AbortController(); controller.abort();
  await assert.rejects(h.run(controller.signal), error => (error as { code: string }).code === 'canceled');
});

test('the saved-audio admission limit applies before any native work', async () => {
  const h = setup({ infoSize: 1001, native: {
    transcribe: async () => { assert.fail('Oversized recording reached native recognition'); }, cancel: async () => {},
  } });
  await assert.rejects(h.run(), error => (error as { code: string }).code === 'too_large');
});
