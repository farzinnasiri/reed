import assert from 'node:assert/strict';
import test from 'node:test';
import { withTranscriptionSlot } from '../lib/speech/transcription-slots';
function deferred() { let resolve!: () => void; const promise = new Promise<void>(r => { resolve = r; }); return { promise, resolve }; }
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r)); };

test('all editors share two transcription slots; queued cancellation never starts a transport', async () => {
  const a = deferred(); const b = deferred(); const started: string[] = [];
  const canceled = new AbortController();
  const one = withTranscriptionSlot(new AbortController().signal, () => { started.push('chat'); return a.promise; });
  const two = withTranscriptionSlot(new AbortController().signal, () => { started.push('session'); return b.promise; });
  const three = withTranscriptionSlot(canceled.signal, async () => { started.push('onboarding'); });
  const checked = assert.rejects(three);
  const four = withTranscriptionSlot(new AbortController().signal, async () => { started.push('next'); });
  await flush(); assert.deepEqual(started, ['chat', 'session']);
  canceled.abort(); await checked;
  a.resolve(); await one; await four; b.resolve(); await two;
  assert.deepEqual(started, ['chat', 'session', 'next']);
});
