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
function setup(options: {
  platform?: string; native?: ReedSpeechNative | null; localTimeout?: number; cloudFails?: boolean; infoSize?: number;
} = {}) {
  const uploaded: { uri: string; headers: Record<string, string> }[] = [];
  const events: Record<string, unknown>[] = [];
  let tokens = 0;
  const api = platformModule<typeof import('../lib/speech/transcription-api')>('lib/speech/transcription-api.ts', {
    'react-native': { Platform: { OS: options.platform ?? 'ios' } },
    '@/modules/reed-speech': options.native ?? null,
    '@/lib/env': { appEnv: { convexSiteUrl: 'https://synthetic.test' } },
    '@/lib/client-observability': { startClientWideEvent: () => ({
      set: (attrs: Record<string, unknown>) => events.push(attrs),
      end: (attrs: Record<string, unknown>) => events.push(attrs), fail() {},
    }) },
    './limits': {
      SPEECH_LOCAL_ATTEMPT_TIMEOUT_MS: options.localTimeout ?? 1000,
      SPEECH_ATTEMPT_TIMEOUT_MS: 1000, SPEECH_JOB_DEADLINE_MS: 2000,
      MAX_SPEECH_BYTES: 1000, speechExtension: () => 'm4a',
    },
    'expo-file-system/legacy': {
      getInfoAsync: async () => ({ exists: true, isDirectory: false, size: options.infoSize ?? 100 }),
      FileSystemUploadType: { BINARY_CONTENT: 0 }, FileSystemSessionType: { FOREGROUND: 0 },
      createUploadTask: (_url: string, uri: string, { headers }: { headers: Record<string, string> }) => ({
        uploadAsync: async () => {
          uploaded.push({ uri, headers });
          return options.cloudFails
            ? { status: 503, body: JSON.stringify({ code: 'provider', error: 'PRIVATE SERVER TEXT' }) }
            : { status: 200, body: JSON.stringify({ text: 'Cloud transcript', formatting: 'complete' }) };
        },
        cancelAsync: async () => {},
      }),
    },
    './journal-storage': { readSpeechBlob: async () => new Blob(['saved audio'], { type: 'audio/mp4' }) },
  });
  const run = (signal?: AbortSignal, actor: 'chat' | 'session_notes' | 'onboarding_notes' = 'chat') =>
    api.transcribeLocalSpeechRecording({ actor, recording, clipId: 'same-clip', signal,
      getToken: async () => { tokens++; return 'synthetic-token'; } });
  return { run, uploaded, events, tokens: () => tokens };
}

test('iOS transcribes all dictation destinations locally without an auth call or upload', async () => {
  const seen: string[] = [];
  const h = setup({ native: {
    transcribe: async (_id, uri) => { seen.push(uri); return '  Squat 80 kilos, five reps.  '; },
    cancel: async () => { assert.fail('Completed recognition must not be canceled'); },
  } });
  for (const actor of ['chat', 'session_notes', 'onboarding_notes'] as const) {
    assert.deepEqual(await h.run(undefined, actor), {
      text: 'Squat 80 kilos, five reps.', rawText: 'Squat 80 kilos, five reps.', formatting: 'not_requested',
    });
  }
  assert.deepEqual(seen, [recording.uri, recording.uri, recording.uri]);
  assert.equal(h.tokens(), 0);
  assert.deepEqual(h.uploaded, []);
  assert.ok(h.events.every(event => event['speech.engine'] === 'apple_on_device'));
});

test('missing modules, unsupported devices/languages, empty text and native failures use the same saved clip in the cloud', async () => {
  for (const native of [null, {
    transcribe: async () => { throw new Error('PRIVATE PLATFORM ERROR'); }, cancel: async () => {},
  }, { transcribe: async () => '  ', cancel: async () => {} }]) {
    const h = setup({ native });
    assert.equal((await h.run()).text, 'Cloud transcript');
    assert.equal(h.tokens(), 1);
    assert.equal(h.uploaded.length, 1);
    assert.equal(h.uploaded[0].uri, recording.uri);
    assert.equal(h.uploaded[0].headers['X-Reed-Speech-Clip'], 'same-clip');
    assert.ok(h.events.some(event => event['speech.engine'] === 'cloud'));
  }
});

test('Android and web never call the Apple module', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ text: 'Cloud transcript' }));
    for (const platform of ['web', 'android']) {
      const h = setup({ platform, native: {
        transcribe: async () => { assert.fail('Apple transcription on another platform'); },
        cancel: async () => { assert.fail('Apple cancellation on another platform'); },
      } });
      assert.equal((await h.run()).text, 'Cloud transcript');
      assert.equal(h.tokens(), 1);
    }
  } finally { globalThis.fetch = originalFetch; }
});

test('aborting one local request cancels only that attempt, never uploads, and ignores late native results', async () => {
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
  assert.deepEqual(h.uploaded, []);
  assert.equal(h.tokens(), 0);
});

test('local timeouts cancel the real native task and fall back; a retry gets a fresh native id', async () => {
  const late = deferred<string>(); const ids: string[] = []; const canceled: string[] = [];
  const h = setup({ localTimeout: 10, native: {
    transcribe: id => { ids.push(id); return ids.length === 1 ? late.promise : Promise.resolve('Retry transcript'); },
    cancel: async id => { canceled.push(id); },
  } });
  assert.equal((await h.run()).text, 'Cloud transcript');
  assert.deepEqual(canceled, [ids[0]]);
  late.resolve('Late local transcript');
  assert.equal((await h.run()).text, 'Retry transcript');
  assert.notEqual(ids[0], ids[1]);
  assert.equal(h.uploaded.length, 1);
});

test('already-aborted jobs start neither recognition nor cloud upload', async () => {
  const h = setup({ native: {
    transcribe: async () => { assert.fail('Canceled recognition started'); }, cancel: async () => {},
  } });
  const controller = new AbortController(); controller.abort();
  await assert.rejects(h.run(controller.signal), error => (error as { code: string }).code === 'canceled');
  assert.equal(h.tokens(), 0);
  assert.deepEqual(h.uploaded, []);
});

test('local recognition preserves the saved-audio admission limit before doing native work', async () => {
  const h = setup({ infoSize: 1001, native: {
    transcribe: async () => { assert.fail('Oversized recording reached native recognition'); }, cancel: async () => {},
  } });
  await assert.rejects(h.run(), error => (error as { code: string }).code === 'too_large');
  assert.equal(h.tokens(), 0);
  assert.deepEqual(h.uploaded, []);
});

test('a failed cloud fallback keeps the existing retry classification and hides native/provider detail', async () => {
  const h = setup({ cloudFails: true, native: {
    transcribe: async () => { throw new Error('PRIVATE PLATFORM ERROR'); }, cancel: async () => {},
  } });
  await assert.rejects(h.run(), error => {
    assert.equal((error as { code: string }).code, 'provider');
    assert.equal((error as { retryable: boolean }).retryable, false);
    assert.doesNotMatch((error as Error).message, /PRIVATE/);
    return true;
  });
  assert.equal(h.uploaded.length, 1);
});
