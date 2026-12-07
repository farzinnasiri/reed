import assert from 'node:assert/strict';
import test from 'node:test';
import { platformModule } from './helpers/platform-module';

const recording = { uri: 'file:///speech.m4a', mimeType: 'audio/mp4', durationMs: 1000 };
function api(options: { platform?: string; upload?: () => Promise<unknown>; infoSize?: number; timeout?: number; total?: number } = {}) {
  let canceled = 0;
  const module = platformModule<typeof import('../lib/speech/transcription-api')>('lib/speech/transcription-api.ts', {
    '@/lib/env': { appEnv: { convexSiteUrl: 'https://synthetic.test' } },
    '@/lib/client-observability': { startClientWideEvent: () => ({ set() {}, end() {}, fail() {} }) },
    './journal-storage': { readSpeechBlob: async () => new Blob(['synthetic-audio'], { type: 'audio/mp4' }) },
    './limits': { MAX_SPEECH_BYTES: 1000, SPEECH_ATTEMPT_TIMEOUT_MS: options.timeout ?? 100, SPEECH_JOB_DEADLINE_MS: options.total ?? 300,
      speechExtension: () => 'm4a' },
    'react-native': { Platform: { OS: options.platform ?? 'web' } },
    'expo-file-system/legacy': {
      getInfoAsync: async () => ({ exists: true, isDirectory: false, size: options.infoSize ?? 100 }),
      FileSystemUploadType: { BINARY_CONTENT: 0 }, FileSystemSessionType: { FOREGROUND: 0 },
      createUploadTask: () => ({ uploadAsync: options.upload ?? (() => new Promise(() => {})), cancelAsync: async () => { canceled++; } }),
    },
  });
  return { module, canceled: () => canceled };
}
const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });

test('configuration and other permanent error codes override a 503 retry status and hide raw errors', async () => {
  for (const code of ['configuration', 'provider', 'empty_transcript', 'unauthorized', 'too_large', 'unsupported_media']) {
    const h = api(); let calls = 0;
    globalThis.fetch = async () => { calls++; return new Response(JSON.stringify({ code, error: 'PRIVATE PROVIDER DETAIL' }), { status: 503 }); };
    await assert.rejects(h.module.transcribeLocalSpeechRecording({ actor: 'chat', getToken: async () => 'synthetic-token', recording }), error => {
      assert.equal((error as { retryable: boolean }).retryable, false); assert.doesNotMatch((error as Error).message, /PRIVATE/); return true;
    });
    assert.equal(calls, 1);
  }
});
test('a 429 rate limit fails after one request instead of spending more quota on automatic retries', async () => {
  const h = api(); let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response(JSON.stringify({ code: 'rate_limited', error: 'Too many voice requests.' }), { status: 429 }); };
  await assert.rejects(h.module.transcribeLocalSpeechRecording({ actor: 'chat', getToken: async () => 'synthetic-token', recording }), error => (error as { code: string }).code === 'rate_limited');
  assert.equal(calls, 1);
});
test('an auth promise that never settles is bounded by the job deadline', async () => {
  const h = api({ timeout: 20, total: 35 });
  await assert.rejects(h.module.transcribeLocalSpeechRecording({ actor: 'chat', getToken: () => new Promise(() => {}), recording }), error => (error as { code: string }).code === 'deadline');
});
test('native timeout cancels the actual upload task and retains retryable classification', async () => {
  const h = api({ platform: 'ios', timeout: 20, total: 35 });
  await assert.rejects(h.module.transcribeLocalSpeechRecording({ actor: 'session_notes', getToken: async () => 'synthetic-token', recording }), error => (error as { code: string }).code === 'deadline');
  assert.equal(h.canceled(), 1);
});
test('sign-out/unmount abort cancels native transport without issuing another attempt', async () => {
  const h = api({ platform: 'android' }); const controller = new AbortController();
  const pending = h.module.transcribeLocalSpeechRecording({ actor: 'chat', getToken: async () => 'synthetic-token', recording, signal: controller.signal });
  const checked = assert.rejects(pending, error => (error as { code: string }).code === 'canceled');
  await new Promise(resolve => setTimeout(resolve, 5)); controller.abort(); await checked;
  assert.equal(h.canceled(), 1);
});
test('raw browser upload preserves MIME, clip identity and separate fallback transcript', async () => {
  const h = api(); let init!: RequestInit;
  globalThis.fetch = async (_url, options) => { init = options!; return new Response(JSON.stringify({ text: 'Raw notes', rawText: 'Raw notes', formatting: 'fallback' })); };
  const result = await h.module.transcribeLocalSpeechRecording({ actor: 'onboarding_notes', getToken: async () => 'synthetic-token', recording, clipId: 'clip-a' });
  assert.equal(result.formatting, 'fallback'); assert.equal(result.rawText, 'Raw notes');
  assert.equal((init.body as Blob).size, 15);
  assert.equal((init.headers as Record<string, string>)['X-Reed-Speech-Clip'], 'clip-a');
  assert.equal((init.headers as Record<string, string>)['Content-Type'], 'audio/mp4');
  assert.equal(init.signal?.aborted, false);
});
test('oversized native files are rejected before allocating an upload task', async () => {
  const h = api({ platform: 'ios', infoSize: 1001 });
  await assert.rejects(h.module.transcribeLocalSpeechRecording({ actor: 'chat', getToken: async () => 'synthetic-token', recording }), error => (error as { code: string }).code === 'too_large');
  assert.equal(h.canceled(), 0);
});
