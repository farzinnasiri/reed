import assert from 'node:assert/strict';
import test from 'node:test';
import { DictationSession, type SpeechJournal, type SpeechJournalStorage, type ClipJob } from '../lib/speech/dictation-session';
import { MAX_RECORDING_MS, MAX_PENDING_CLIPS } from '../lib/speech/limits';
import { platformModule } from './helpers/platform-module';
import type { SpeechTranscriptionResponse } from '../lib/speech/transcription-api';

function deferred<T>() {
  let resolve!: (value: T) => void; let reject!: (error: unknown) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}
const recording = (id: string) => ({ uri: `file:///${id}.m4a`, durationMs: 1000, mimeType: 'audio/mp4' });
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };
const sessions: DictationSession[] = [];
test.afterEach(async () => { for (const session of sessions.splice(0)) session.suspend(); await settle(); });
function harness(options: { maxLength?: number; initialText?: string; ownerId?: string; destination?: string } = {}) {
  let saved: SpeechJournal | null = null;
  let saveFails = false;
  const removed: string[] = [];
  const requested: string[] = [];
  const requests = new Map<string, ReturnType<typeof deferred<SpeechTranscriptionResponse>>>();
  const signals: AbortSignal[] = [];
  const storage: SpeechJournalStorage = {
    async load() { return structuredClone(saved); },
    async save(journal) { if (saveFails) throw new Error('Synthetic quota failure'); saved = structuredClone(journal); },
    async retain(_id, audio) { return { ...audio }; },
    async remove(audio) { removed.push(audio.uri); },
  };
  const config = { ownerId: options.ownerId ?? 'account-a', destination: options.destination ?? 'chat', initialText: options.initialText ?? '', maxLength: options.maxLength, storage,
    transcribe(job: ClipJob, signal: AbortSignal) {
      requested.push(job.id); signals.push(signal);
      const result = deferred<SpeechTranscriptionResponse>(); requests.set(job.id, result); return result.promise;
    } };
  const session = new DictationSession(config); sessions.push(session);
  return { session, config, requests, requested, removed, signals,
    saved: () => saved, failSaving(value: boolean) { saveFails = value; } };
}

test('two transport jobs overlap capture; results append in capture order to current manual edits once', async () => {
  const h = harness(); await h.session.resume();
  await h.session.addClip('a', recording('a')); await h.session.addClip('b', recording('b')); await h.session.addClip('c', recording('c'));
  assert.deepEqual(h.requested, ['a', 'b']); assert.equal(h.session.canStart(), true);
  h.session.setCapture('recording'); h.session.changeText('typed while speaking');
  h.requests.get('b')!.resolve({ text: 'second' }); await settle();
  assert.equal(h.session.getSnapshot().journal.text, 'typed while speaking');
  assert.deepEqual(h.requested, ['a', 'b', 'c']);
  h.session.changeText('edited while waiting');
  h.requests.get('a')!.resolve({ text: 'first' }); await settle();
  assert.equal(h.session.getSnapshot().journal.text, 'edited while waiting first second');
  assert.equal(h.session.getSnapshot().blocked, true);
  h.requests.get('c')!.resolve({ text: 'third' }); await settle();
  h.session.setCapture('idle'); await settle();
  assert.equal(h.session.getSnapshot().blocked, false);
  await h.session.retry('a'); assert.equal(h.requested.length, 3);
  assert.deepEqual(h.saved()!.receipts, ['a', 'b', 'c']);
  assert.equal(h.saved()!.text, 'edited while waiting first second third');
});

test('failed first clip holds later text; reset cannot silently discard; retry or explicit discard releases order', async () => {
  const h = harness(); await h.session.resume();
  await h.session.addClip('a', recording('a')); await h.session.addClip('b', recording('b'));
  h.requests.get('a')!.reject(new Error('Synthetic failure'));
  h.requests.get('b')!.resolve({ text: 'second' }); await settle();
  assert.equal(h.session.getSnapshot().blocked, true);
  assert.equal(await h.session.reset(), false);
  assert.deepEqual(h.removed, []);
  // A microphone preparation failure is independent and cannot remove either clip.
  h.session.setCapture('starting'); h.session.setCapture('idle'); assert.deepEqual(h.removed, []);
  await h.session.retry('a'); h.requests.get('a')!.resolve({ text: 'first' }); await settle();
  assert.equal(h.session.getSnapshot().journal.text, 'first second');
  await h.session.addClip('c', recording('c')); await h.session.addClip('d', recording('d'));
  h.requests.get('c')!.reject(new Error('Synthetic permanent failure')); h.requests.get('d')!.resolve({ text: 'fourth' }); await settle();
  await h.session.discard('c'); await settle();
  assert.equal(h.session.getSnapshot().journal.text, 'first second fourth');
  assert.equal(h.session.getSnapshot().blocked, false);
});

test('full overflow and raw transcript survive suspension/reopen at both existing note limits', async () => {
  for (const maxLength of [2000, 4000]) {
    const h = harness({ maxLength, initialText: 'manual note' }); await h.session.resume();
    await h.session.addClip('a', recording('a'));
    const text = 'spoken '.repeat(900);
    h.requests.get('a')!.resolve({ text, rawText: 'original '+text }); await settle();
    const before = h.session.getSnapshot();
    assert.equal(before.journal.text, 'manual note');
    assert.equal(before.journal.jobs[0].status, 'overflow');
    assert.equal(before.journal.jobs[0].result!.text, text);
    assert.equal(before.blocked, true); assert.deepEqual(h.removed, []);
    h.session.suspend(); await settle();
    const reopened = new DictationSession(h.config); sessions.push(reopened); await reopened.resume();
    assert.equal(reopened.getSnapshot().journal.jobs[0].result!.rawText, 'original '+text);
    await reopened.resolveOverflow('a', 'shortened by the user'); await settle();
    assert.equal(reopened.getSnapshot().journal.text, 'manual note shortened by the user');
    assert.deepEqual(reopened.getSnapshot().journal.receipts, ['a']);
  }
});

test('suspension aborts requests; a late result cannot touch another account or destination', async () => {
  const h = harness(); await h.session.resume(); await h.session.addClip('a', recording('a'));
  const old = h.requests.get('a')!;
  h.session.suspend(); assert.equal(h.signals[0].aborted, true); await settle();
  assert.equal(h.saved()!.jobs[0].status, 'queued'); assert.deepEqual(h.removed, []);
  const other = harness({ ownerId: 'account-b' }); await other.session.resume(); other.session.changeText('other account');
  old.resolve({ text: 'must not arrive' }); await settle();
  assert.equal(h.session.getSnapshot().journal.text, '');
  assert.equal(other.session.getSnapshot().journal.text, 'other account');
  // Wrong-account journal is rejected before text or audio can be exposed.
  const wrong = new DictationSession({ ...h.config, ownerId: 'account-b' }); await wrong.resume();
  assert.equal(wrong.getSnapshot().loaded, false); assert.equal(wrong.getSnapshot().journal.text, '');
  const reopened = new DictationSession(h.config); sessions.push(reopened); await reopened.resume();
  h.requests.get('a')!.resolve({ text: 'recovered' }); await settle();
  assert.equal(reopened.getSnapshot().journal.text, 'recovered');
});

test('receipt and draft commit precede audio deletion; quota failure keeps audio and blocks Send', async () => {
  const h = harness(); await h.session.resume(); await h.session.addClip('a', recording('a'));
  h.failSaving(true); h.requests.get('a')!.resolve({ text: 'kept' }); await settle();
  assert.deepEqual(h.removed, []); assert.equal(h.session.getSnapshot().blocked, true);
  h.failSaving(false); await h.session.retryStorage(); await settle();
  assert.equal(h.saved()!.text, 'kept'); assert.deepEqual(h.saved()!.receipts, ['a']);
  assert.deepEqual(h.removed, ['file:///a.m4a']);
  h.session.suspend(); await settle();
  const reopened = new DictationSession(h.config); sessions.push(reopened); await reopened.resume(); await settle();
  assert.equal(reopened.getSnapshot().journal.text, 'kept');
  assert.deepEqual(h.requested, ['a']);
});

test('5:00 and 10:00 warnings are monotonic; lifecycle elapsed time reaches the one finalization boundary', async () => {
  const h = harness(); await h.session.resume(); h.session.setCapture('starting'); h.session.setCapture('recording');
  assert.equal(h.session.tick(299_999), false); assert.equal(h.session.getSnapshot().warning, null);
  h.session.tick(300_000); assert.equal(h.session.getSnapshot().warning, 'gentle');
  h.session.tick(600_000); assert.equal(h.session.getSnapshot().warning, 'ending');
  h.session.tick(300_000); assert.equal(h.session.getSnapshot().warning, 'ending');
  assert.equal(h.session.tick(MAX_RECORDING_MS), true);
  h.session.setCapture('idle'); assert.equal(h.requested.length, 0); // Timer never sends or restarts.
});

test('the pending backlog is bounded without expiring failed clips', async () => {
  const h = harness(); await h.session.resume();
  for (let i = 0; i < MAX_PENDING_CLIPS; i++) await h.session.addClip(String(i), recording(String(i)));
  assert.equal(h.session.canStart(), false); assert.equal(h.removed.length, 0);
  await h.session.discard('0'); assert.equal(h.session.canStart(), true);
});

test('the session deadline also bounds time waiting for a transport slot and retains audio', async () => {
  const h = harness();
  const { DictationSession: BoundedSession } = platformModule<typeof import('../lib/speech/dictation-session')>('lib/speech/dictation-session.ts', {
    './limits': { MAX_TRANSCRIPTION_JOBS: 2, MAX_PENDING_CLIPS: 12, SPEECH_JOB_DEADLINE_MS: 20 },
  });
  let signal: AbortSignal | undefined;
  const session = new BoundedSession({ ...h.config, transcribe: (_job, cancellation) => { signal = cancellation; return new Promise(() => {}); } });
  await session.resume(); await session.addClip('a', recording('a'));
  await new Promise(resolve => setTimeout(resolve, 30)); await settle();
  assert.equal(signal?.aborted, true); assert.equal(session.getSnapshot().journal.jobs[0].status, 'failed');
  assert.equal(session.getSnapshot().blocked, true); assert.deepEqual(h.removed, []); session.suspend();
});

test('formatted text fitting a note does not silently discard a longer raw transcript', async () => {
  const h = harness({ maxLength: 2000 }); await h.session.resume(); await h.session.addClip('a', recording('a'));
  h.requests.get('a')!.resolve({ text: 'short formatting', rawText: 'raw speech '.repeat(600) }); await settle();
  assert.equal(h.session.getSnapshot().journal.jobs[0].status, 'overflow'); assert.deepEqual(h.removed, []);
  await h.session.resolveOverflow('a', 'user shortened note'); await settle();
  assert.equal(h.session.getSnapshot().journal.text, 'user shortened note');
});

test('a clip the provider hears no speech in leaves quietly: no failure to resolve, later text still lands, Send unblocks', async () => {
  const h = harness(); await h.session.resume();
  await h.session.addClip('silent', recording('silent')); await h.session.addClip('spoken', recording('spoken'));
  h.requests.get('spoken')!.resolve({ text: 'after silence' });
  h.requests.get('silent')!.reject(Object.assign(new Error('No speech was detected.'), { code: 'empty_transcript', retryable: false }));
  await settle();
  const snapshot = h.session.getSnapshot();
  assert.equal(snapshot.silent, 1);
  assert.equal(snapshot.journal.jobs.some(job => job.status === 'failed'), false);
  assert.equal(snapshot.journal.text, 'after silence');
  assert.equal(snapshot.blocked, false);
  assert.ok(h.removed.includes('file:///silent.m4a'));
});

test('failed clips show authored transcription copy, never a raw platform message', async () => {
  const h = harness(); await h.session.resume();
  await h.session.addClip('a', recording('a')); await h.session.addClip('b', recording('b'));
  h.requests.get('a')!.reject(Object.assign(new Error("On-device dictation isn't available on this device."), {
    code: 'unavailable', retryable: false, userMessage: "On-device dictation isn't available on this device.",
  }));
  h.requests.get('b')!.reject(new Error('PRIVATE PLATFORM ERROR')); await settle();
  const [a, b] = h.session.getSnapshot().journal.jobs;
  assert.equal(a.error, "On-device dictation isn't available on this device.");
  assert.equal(a.retryable, false);
  assert.equal(b.error, 'Could not transcribe this clip. Retry or discard it.');
});
