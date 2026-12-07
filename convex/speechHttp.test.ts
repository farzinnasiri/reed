/// <reference types="vite/client" />
import { beforeEach, expect, test, vi } from 'vitest';
import { convexTest } from 'convex-test';
import { getFunctionName } from 'convex/server';
import type { ActionCtx } from './_generated/server';
import { internal } from './_generated/api';
import schema from './schema';
import { transcribeSpeechHttp } from './speechHttp';
import { MAX_SPEECH_BYTES } from '../lib/speech/limits';
const transcribe = vi.hoisted(() => vi.fn(async (_input: { actor: string; file: File }) => ({ text: 'Synthetic transcript', rawText: 'Synthetic transcript', formatting: 'not_requested' })));
vi.mock('./speech', async importOriginal => ({ ...await importOriginal<typeof import('./speech')>(), transcribeSpeech: transcribe }));
const modules = import.meta.glob('./**/*.ts');
const context = (signedIn = true, allowed = true) => ({
  auth: { getUserIdentity: async () => signedIn ? { subject: 'test', tokenIdentifier: 'issuer|test' } : null },
  runMutation: vi.fn(async (reference: Parameters<typeof getFunctionName>[0]) => getFunctionName(reference).endsWith(':admit') ? allowed : null),
}) as unknown as ActionCtx;
beforeEach(() => transcribe.mockClear());
const raw = (body: BodyInit = 'audio-fixture', type = 'audio/webm', actor = 'onboarding_notes') => new Request('https://example.test/speech/transcribe', {
  method: 'POST', body, headers: { 'content-type': type, 'x-reed-speech-actor': actor },
});

test.each(['raw', 'multipart'])('authenticated onboarding voice notes accept %s audio', async format => {
  const audio = new File(['audio-fixture'], 'note.webm', { type: 'audio/webm' });
  const form = new FormData(); form.set('actor', 'onboarding_notes'); form.set('audio', audio);
  const response = await transcribeSpeechHttp(context(), format === 'raw' ? raw(audio) : new Request('https://example.test/speech/transcribe', { method: 'POST', body: form }));
  expect(response.status).toBe(200); expect(await response.json()).toMatchObject({ text: 'Synthetic transcript' });
  expect(transcribe.mock.calls[0]?.[0]).toMatchObject({ actor: 'onboarding_notes' });
});
test('auth and admission precede reading an untrusted request body', async () => {
  expect((await transcribeSpeechHttp(context(false), raw())).status).toBe(401);
  expect((await transcribeSpeechHttp(context(true, false), raw())).status).toBe(429);
  expect(transcribe).not.toHaveBeenCalled();
});
test('unknown actor and unsupported MIME are rejected', async () => {
  expect((await transcribeSpeechHttp(context(), raw('x', 'audio/webm', 'invalid'))).status).toBe(400);
  expect((await transcribeSpeechHttp(context(), raw('x', 'text/plain'))).status).toBe(415);
  const form = new FormData(); form.set('actor', 'chat'); form.set('audio', new File(['bad'], 'bad.mp4', { type: 'text/plain' }));
  expect((await transcribeSpeechHttp(context(), new Request('https://example.test', { method: 'POST', body: form }))).status).toBe(415);
  expect(transcribe).not.toHaveBeenCalled();
});
test('streamed byte limit works without content-length and cancels the reader', async () => {
  const canceled = vi.fn();
  const body = new ReadableStream({ pull(controller) { controller.enqueue(new Uint8Array(1024 * 1024)); }, cancel: canceled });
  const request = new Request('https://example.test', { method: 'POST', body, headers: { 'content-type': 'audio/webm', 'x-reed-speech-actor': 'chat' }, duplex: 'half' } as RequestInit);
  expect((await transcribeSpeechHttp(context(), request)).status).toBe(413);
  expect(canceled).toHaveBeenCalled(); expect(transcribe).not.toHaveBeenCalled();
});
test('declared excess bytes reject early; unexpected errors stay private and release admission', async () => {
  const request = raw(); request.headers.set('content-length', String(MAX_SPEECH_BYTES + 1));
  const ctx = context(); expect((await transcribeSpeechHttp(ctx, request)).status).toBe(413);
  expect(ctx.runMutation).toHaveBeenCalledTimes(2);
  transcribe.mockRejectedValueOnce(new Error('PRIVATE EXCEPTION'));
  const response = await transcribeSpeechHttp(context(), raw());
  expect(response.status).toBe(500); expect(JSON.stringify(await response.json())).not.toContain('PRIVATE');
});
test('deployment admission enforces two leases, 12 attempts per 10 minutes and account isolation', async () => {
  const t = convexTest(schema, modules);
  const a = t.withIdentity({ subject: 'a', issuer: 'issuer', tokenIdentifier: 'issuer|a' });
  const b = t.withIdentity({ subject: 'b', issuer: 'issuer', tokenIdentifier: 'issuer|b' });
  const outcomes = await Promise.all(['1', '2', '3'].map(lease => a.mutation(internal.speechHttp.admit, { lease })));
  expect(outcomes.filter(Boolean)).toHaveLength(2);
  expect(await b.mutation(internal.speechHttp.admit, { lease: '1' })).toBe(true);
  await b.mutation(internal.speechHttp.release, { lease: '1' });
  await a.mutation(internal.speechHttp.release, { lease: '1' }); await a.mutation(internal.speechHttp.release, { lease: '2' });
  for (let i = 0; i < 10; i++) {
    expect(await a.mutation(internal.speechHttp.admit, { lease: `next-${i}` })).toBe(true);
    await a.mutation(internal.speechHttp.release, { lease: `next-${i}` });
  }
  expect(await a.mutation(internal.speechHttp.admit, { lease: 'thirteenth' })).toBe(false);
  await t.run(async ctx => {
    const row = await ctx.db.query('speechAdmission').withIndex('by_owner', q => q.eq('owner', 'issuer|a')).unique();
    await ctx.db.patch('speechAdmission', row!._id, { windowStart: Date.now() - 600_001, leases: [{ id: 'stale', expiresAt: Date.now() - 1 }] });
  });
  expect(await a.mutation(internal.speechHttp.admit, { lease: 'new-window' })).toBe(true);
});
