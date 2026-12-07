import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import type { SpeechJournal, SpeechJournalStorage } from './dictation-session';
import { MAX_SPEECH_BYTES, speechExtension } from './limits';
import { withAbort } from './abort';

const DATABASE = 'reed-dictation-v1';
let database: Promise<IDBDatabase> | undefined;
function openDatabase() {
  if (!database) database = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('Device storage unavailable')); return; }
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore('drafts'); request.result.createObjectStore('audio'); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('Device storage unavailable'));
    request.onblocked = () => reject(new Error('Device storage busy'));
  }).catch(error => { database = undefined; throw error; });
  return database;
}
async function idb<T>(store: string, mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, mode);
    const request = operation(transaction.objectStore(store));
    // A request's success event is not a durable transaction commit.
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = transaction.onerror = () => reject(new Error('Device storage failed'));
  });
}
export function createSpeechJournalStorage(ownerId: string, destination: string): SpeechJournalStorage {
  const scope = `${encodeURIComponent(ownerId)}:${encodeURIComponent(destination)}`;
  const key = `reed.speech.v1:${scope}`;
  const clearedSources = new Set<string>();
  return {
    async load() {
      const saved = Platform.OS === 'web' ? await idb<SpeechJournal | undefined>('drafts', 'readonly', store => store.get(key)) :
        JSON.parse(await AsyncStorage.getItem(key) ?? 'null') as SpeechJournal | null;
      if (!saved) return null;
      if (saved.version !== 1 || saved.ownerId !== ownerId || saved.destination !== destination || !Array.isArray(saved.jobs) || typeof saved.text !== 'string') throw new Error('Invalid dictation journal');
      return saved;
    },
    async save(journal) {
      if (Platform.OS === 'web') await idb('drafts', 'readwrite', store => store.put(journal, key));
      else await AsyncStorage.setItem(key, JSON.stringify(journal));
      // The durable URI is now committed with its destination. Source cleanup cannot precede this.
      for (const job of journal.jobs) if (job.recording.temporaryUri && !clearedSources.has(job.recording.temporaryUri)) {
        const temporary = job.recording.temporaryUri;
        try {
          if (temporary.startsWith('blob:')) URL.revokeObjectURL(temporary);
          else if (Platform.OS !== 'web') await FileSystem.deleteAsync(temporary, { idempotent: true });
          clearedSources.add(temporary);
        } catch { /* Retry source cleanup on the next successful journal commit. */ }
      }
    },
    async retain(id, recording) {
      if (Platform.OS === 'web') {
        const uri = `speech-blob:${scope}:${id}`;
        // A previous finalization may have saved its blob just before the journal write failed.
        const retained = await idb<Blob | undefined>('audio', 'readonly', store => store.get(uri));
        if (retained) { validateBytes(retained.size); return { ...recording, uri, mimeType: retained.type || recording.mimeType, byteSize: retained.size }; }
        const blob = await readSpeechBlob(recording.uri);
        validateBytes(blob.size);
        await idb('audio', 'readwrite', store => store.put(blob, uri));
        return { ...recording, uri, temporaryUri: recording.uri, mimeType: blob.type || recording.mimeType, byteSize: blob.size };
      }
      if (!FileSystem.documentDirectory) throw new Error('Device storage unavailable');
      const directory = `${FileSystem.documentDirectory}speech/${encodeURIComponent(ownerId)}/`;
      const uri = `${directory}${id}.${speechExtension(recording.mimeType) ?? 'm4a'}`;
      const existing = await FileSystem.getInfoAsync(uri).catch(() => null);
      if (recording.uri !== uri && !existing?.exists) {
        await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
        await FileSystem.copyAsync({ from: recording.uri, to: uri });
      }
      const info = await FileSystem.getInfoAsync(uri);
      if (!info.exists || info.isDirectory) throw new Error('Missing captured audio');
      validateBytes(info.size);
      return { ...recording, uri, temporaryUri: recording.uri === uri ? recording.temporaryUri : recording.uri, byteSize: info.size };
    },
    async remove(recording) {
      if (recording.uri.startsWith(`speech-blob:${scope}:`)) await idb('audio', 'readwrite', store => store.delete(recording.uri));
      else if (recording.uri.startsWith('blob:')) URL.revokeObjectURL(recording.uri);
      else if (Platform.OS !== 'web') await FileSystem.deleteAsync(recording.uri, { idempotent: true });
      if (recording.temporaryUri?.startsWith('blob:')) URL.revokeObjectURL(recording.temporaryUri);
      else if (recording.temporaryUri && Platform.OS !== 'web') await FileSystem.deleteAsync(recording.temporaryUri, { idempotent: true }).catch(() => {});
    },
  };
}
export async function readSpeechBlob(uri: string, signal?: AbortSignal): Promise<Blob> {
  if (uri.startsWith('speech-blob:')) {
    const blob = await idb<Blob | undefined>('audio', 'readonly', store => store.get(uri));
    if (!blob) throw new Error('Missing saved audio');
    return blob;
  }
  const operation = fetch(uri, { signal }).then(response => response.blob());
  return signal ? withAbort(operation, signal) : operation;
}
function validateBytes(size: number) { if (size <= 0 || size > MAX_SPEECH_BYTES) throw new Error('Invalid recording size'); }
