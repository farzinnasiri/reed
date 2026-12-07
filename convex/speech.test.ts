import { beforeEach, afterEach, expect, test, vi } from 'vitest';
import { OPENAI_TRANSCRIPTION_MODEL, transcribeSpeech } from './speech';
const polish = vi.hoisted(() => vi.fn());
vi.mock('@langchain/openai', () => ({ ChatOpenAI: class { invoke = polish; } }));
beforeEach(() => { vi.stubEnv('OPENAI_API_KEY', 'synthetic-unused-key'); polish.mockReset(); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); });
const file = () => new File(['synthetic-audio'], 'speech.m4a', { type: 'audio/mp4' });

test('exact gpt-transcribe file API contract; key stays on provider request only', async () => {
  const fetcher = vi.fn(async () => new Response(JSON.stringify({ text: '10 reps, no pain', languages: [{ code: 'en' }] })));
  vi.stubGlobal('fetch', fetcher);
  const result = await transcribeSpeech({ actor: 'chat', file: file() });
  expect(OPENAI_TRANSCRIPTION_MODEL).toBe('gpt-transcribe');
  expect(result).toEqual({ text: '10 reps, no pain', rawText: '10 reps, no pain', formatting: 'not_requested' });
  const init = (fetcher.mock.calls[0] as unknown as [string, RequestInit])[1];
  const form = init.body as unknown as { get(name: string): unknown };
  expect(form.get('model')).toBe('gpt-transcribe'); expect(form.get('file')).toBeInstanceOf(File);
  expect(form.get('language')).toBeNull(); expect(form.get('response_format')).toBeNull();
  expect(init.headers).toEqual({ Authorization: 'Bearer synthetic-unused-key' });
  expect(init.signal).toBeInstanceOf(AbortSignal);
});
test.each(['throw', 'empty', 'timeout'])('note polish %s preserves the successful raw transcript', async failure => {
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ text: 'Left knee hurt at 80 kg, not 60.' })));
  if (failure === 'throw') polish.mockRejectedValue(new Error('Private formatter failure'));
  if (failure === 'empty') polish.mockResolvedValue({ content: '' });
  if (failure === 'timeout') { vi.useFakeTimers(); polish.mockImplementation(() => new Promise(() => {})); }
  const promise = transcribeSpeech({ actor: 'session_notes', file: file() });
  if (failure === 'timeout') await vi.advanceTimersByTimeAsync(8_100);
  const result = await promise;
  expect(result.text).toBe('Left knee hurt at 80 kg, not 60.'); expect(result.rawText).toBe(result.text); expect(result.formatting).toBe('fallback');
});
test('provider errors are classified without retaining the provider body', async () => {
  for (const [status, code] of [[401, 'configuration'], [403, 'configuration'], [400, 'provider'], [429, 'retryable'], [500, 'retryable']] as const) {
    vi.stubGlobal('fetch', async () => new Response('PRIVATE PROVIDER DETAILS', { status }));
    await expect(transcribeSpeech({ actor: 'chat', file: file() })).rejects.toMatchObject({ code });
    await expect(transcribeSpeech({ actor: 'chat', file: file() })).rejects.not.toThrow('PRIVATE');
  }
});
test('non-cooperating provider fetch hits its deadline and receives cancellation', async () => {
  vi.useFakeTimers(); let signal: AbortSignal | undefined;
  vi.stubGlobal('fetch', (_url: string, init: RequestInit) => { signal = init.signal as AbortSignal; return new Promise(() => {}); });
  const pending = expect(transcribeSpeech({ actor: 'chat', file: file() })).rejects.toMatchObject({ code: 'deadline' });
  await vi.advanceTimersByTimeAsync(75_001); await pending; expect(signal?.aborted).toBe(true);
});
test('empty, oversized and unsupported files never reach the provider', async () => {
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  await expect(transcribeSpeech({ actor: 'chat', file: new File([], 'empty.m4a', { type: 'audio/mp4' }) })).rejects.toMatchObject({ code: 'empty_audio' });
  await expect(transcribeSpeech({ actor: 'chat', file: new File([new Uint8Array(12 * 1024 * 1024 + 1)], 'big.m4a', { type: 'audio/mp4' }) })).rejects.toMatchObject({ code: 'too_large' });
  await expect(transcribeSpeech({ actor: 'chat', file: new File(['x'], 'bad.txt', { type: 'text/plain' }) })).rejects.toMatchObject({ code: 'unsupported_media' });
  expect(fetcher).not.toHaveBeenCalled();
});
