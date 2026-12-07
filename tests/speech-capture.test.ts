import assert from 'node:assert/strict';
import test from 'node:test';
import { platformModule } from './helpers/platform-module';
import { MAX_RECORDING_MS } from '../lib/speech/limits';

function adapter(options: { prepareFails?: boolean; stopFails?: boolean; statusFails?: boolean; missing?: boolean } = {}) {
  const modes: Record<string, unknown>[] = []; const reads: string[] = []; const recordOptions: unknown[] = [];
  const module = platformModule<typeof import('../lib/speech/audio-recording')>('lib/speech/audio-recording.ts', {
    'expo-audio': { setAudioModeAsync: async (mode: Record<string, unknown>) => { modes.push(mode); } },
    '@/lib/app-permissions': { ensureMicrophonePermissionAsync: async () => true },
    'react-native': { Platform: { OS: 'android' } },
    'expo-file-system/legacy': {
      getInfoAsync: async (uri: string) => { reads.push(uri); return options.missing ? { exists: false } : { exists: true, size: 100, isDirectory: false }; },
      readDirectoryAsync: () => { throw new Error('Must never scan unrelated audio'); },
    },
  });
  const recorder = { id: 'recorder', uri: 'file:///exact.m4a',
    getStatus() { if (options.statusFails) throw new Error('Synthetic released recorder'); return { url: this.uri, isRecording: true, durationMillis: 1000 }; },
    async prepareToRecordAsync() { if (options.prepareFails) throw new Error('Synthetic prepare failure'); },
    record(value: unknown) { recordOptions.push(value); },
    async stop() { if (options.stopFails) throw new Error('Synthetic stop failure'); },
  };
  return { module, recorder: recorder as never, modes, reads, recordOptions };
}

test('preparation failure restores the global audio mode and releases the microphone', async () => {
  const h = adapter({ prepareFails: true });
  await assert.rejects(h.module.startLocalSpeechRecording(h.recorder, 'a'));
  assert.equal(h.modes.at(-1)?.allowsRecording, false);
  assert.equal(h.modes.at(-1)?.playsInSilentMode, false);
  assert.equal(h.modes.at(-1)?.interruptionMode, 'mixWithOthers');
  await assert.rejects(h.module.startLocalSpeechRecording(h.recorder, 'b'), error => (error as { code: string }).code !== 'microphone_busy');
});
test('stop failure still restores audio mode and preserves only the exact capture file', async () => {
  const h = adapter({ stopFails: true });
  const capture = await h.module.startLocalSpeechRecording(h.recorder, 'a');
  assert.deepEqual(h.recordOptions, [{ forDuration: MAX_RECORDING_MS / 1000 }]);
  const audio = await h.module.stopLocalSpeechRecording(h.recorder, capture);
  assert.equal(audio.uri, 'file:///exact.m4a');
  assert.deepEqual(h.reads, ['file:///exact.m4a']);
  assert.equal(h.modes.at(-1)?.allowsRecording, false);
});
test('Android missing capture rejects instead of selecting an unrelated cache file', async () => {
  const h = adapter({ missing: true }); const capture = await h.module.startLocalSpeechRecording(h.recorder, 'a');
  await assert.rejects(h.module.stopLocalSpeechRecording(h.recorder, capture));
  assert.deepEqual(h.reads, ['file:///exact.m4a']);
  assert.equal(h.modes.at(-1)?.allowsRecording, false);
});
test('capture identity is immutable and stale capture cannot stop a new microphone owner', async () => {
  const h = adapter(); const first = await h.module.startLocalSpeechRecording(h.recorder, 'a');
  assert.equal(Object.isFrozen(first), true);
  await assert.rejects(h.module.startLocalSpeechRecording(h.recorder, 'b'), /microphone/);
  await h.module.stopLocalSpeechRecording(h.recorder, first);
  const second = await h.module.startLocalSpeechRecording(h.recorder, 'b');
  await assert.rejects(h.module.stopLocalSpeechRecording(h.recorder, first));
  await h.module.stopLocalSpeechRecording(h.recorder, second);
});
test('an unexpected native URI is rejected without looking for a replacement', async () => {
  const h = adapter(); const capture = await h.module.startLocalSpeechRecording(h.recorder, 'a');
  await assert.rejects(h.module.stopLocalSpeechRecording(h.recorder, capture, {
    id: 'recorder', isFinished: true, hasError: false, error: null, url: 'file:///other.m4a',
  }));
  assert.deepEqual(h.reads, []);
});
