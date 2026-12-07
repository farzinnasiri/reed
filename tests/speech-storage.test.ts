import assert from 'node:assert/strict';
import test from 'node:test';
import { platformModule } from './helpers/platform-module';
import type { SpeechJournal } from '../lib/speech/dictation-session';

function storageHarness() {
  const values = new Map<string, string>(); const files = new Set(['file:///capture-a.m4a', 'file:///capture-b.m4a']);
  const deletes: string[] = []; let copyFails = false; let saveFails = false;
  const storage = platformModule<typeof import('../lib/speech/journal-storage')>('lib/speech/journal-storage.ts', {
    '@react-native-async-storage/async-storage': { getItem: async (key: string) => values.get(key) ?? null, setItem: async (key: string, value: string) => { if (saveFails) throw new Error('Synthetic journal failure'); values.set(key, value); } },
    'react-native': { Platform: { OS: 'ios' } },
    'expo-file-system/legacy': {
      documentDirectory: 'file:///documents/', makeDirectoryAsync: async () => {},
      copyAsync: async ({ from, to }: { from: string; to: string }) => { if (copyFails || !files.has(from)) throw new Error('Synthetic copy failure'); files.add(to); },
      getInfoAsync: async (uri: string) => ({ exists: files.has(uri), isDirectory: false, size: 100 }),
      deleteAsync: async (uri: string) => { deletes.push(uri); files.delete(uri); },
    },
  });
  return { storage, deletes, files, failCopy() { copyFails = true; }, failSave(value: boolean) { saveFails = value; } };
}
const audio = (id: string) => ({ uri: `file:///capture-${id}.m4a`, mimeType: 'audio/mp4', durationMs: 1000 });
test('native finalized clips get independent document files; draft plus receipt restore under the exact account/destination', async () => {
  const h = storageHarness(); const owner = h.storage.createSpeechJournalStorage('a', 'session:one');
  const first = await owner.retain('clip-a', audio('a')); const second = await owner.retain('clip-b', audio('b'));
  assert.notEqual(first.uri, second.uri); assert.match(first.uri, /^file:\/\/\/documents\/speech\/a\//);
  assert.equal(first.byteSize, 100); assert.equal(h.files.has(first.uri), true);
  const journal: SpeechJournal = { version: 1, ownerId: 'a', destination: 'session:one', draftId: 'draft', revision: 2,
    text: 'synthetic edited note', source: 'voice', nextSequence: 2, receipts: ['clip-a'], jobs: [
      { id: 'clip-a', sequence: 0, status: 'delivered', recording: first }, { id: 'clip-b', sequence: 1, status: 'failed', recording: second },
    ] };
  await owner.save(journal);
  const restored = await h.storage.createSpeechJournalStorage('a', 'session:one').load();
  assert.deepEqual(restored, journal);
  assert.equal(await h.storage.createSpeechJournalStorage('b', 'session:one').load(), null);
  assert.equal(await h.storage.createSpeechJournalStorage('a', 'session:two').load(), null);
  await owner.remove(first); assert.equal(h.files.has(first.uri), false); assert.equal(h.files.has(second.uri), true);
});
test('failed durable copy keeps the original capture rather than claiming it is saved', async () => {
  const h = storageHarness(); h.failCopy(); const owner = h.storage.createSpeechJournalStorage('a', 'chat');
  await assert.rejects(owner.retain('clip-a', audio('a')));
  assert.deepEqual(h.deletes, []); assert.equal(h.files.has(audio('a').uri), true);
});

test('source audio survives a failed journal commit; the owned document copy can be recovered by exact clip ID', async () => {
  const h = storageHarness(); const owner = h.storage.createSpeechJournalStorage('a', 'chat');
  const retained = await owner.retain('clip-a', audio('a'));
  assert.equal(h.files.has(audio('a').uri), true); assert.deepEqual(h.deletes, []);
  const journal: SpeechJournal = { version: 1, ownerId: 'a', destination: 'chat', draftId: 'draft', revision: 0, text: '', source: 'typed', nextSequence: 1, receipts: [], jobs: [{ id: 'clip-a', sequence: 0, status: 'queued', recording: retained }] };
  h.failSave(true); await assert.rejects(owner.save(journal));
  assert.equal(h.files.has(audio('a').uri), true); assert.equal(h.files.has(retained.uri), true);
  h.files.delete(audio('a').uri); // Cache was purged; recovery must find only this capture's exact document path.
  const recovered = await owner.retain('clip-a', audio('a')); assert.equal(recovered.uri, retained.uri);
  h.failSave(false); await owner.save(journal);
  assert.equal(h.files.has(retained.uri), true);
});
