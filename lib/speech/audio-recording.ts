import { setAudioModeAsync, type AudioRecorder, type RecordingStatus } from 'expo-audio';
import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import { ensureMicrophonePermissionAsync } from '@/lib/app-permissions';
import { MAX_RECORDING_MS, MAX_SPEECH_BYTES, speechExtension } from './limits';

export type LocalSpeechRecording = { durationMs: number; mimeType: string; uri: string; byteSize?: number; temporaryUri?: string };
export type SpeechCapture = Readonly<{ id: string; recorderId: string; startedAt: number; preparedUri: string | null }>;
let microphoneOwner: { id: string; recorder: AudioRecorder; capture?: SpeechCapture } | null = null;
const MIN_RECORDING_MS = 350;
export class SpeechRecordingError extends Error {
  constructor(message: string, public code: 'empty_recording' | 'permission_denied' | 'recording_failed' | 'microphone_busy') { super(message); this.name = 'SpeechRecordingError'; }
}
export async function restoreSpeechAudioMode() {
  await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: false, interruptionMode: 'mixWithOthers' }).catch(() => {});
}
export async function startLocalSpeechRecording(recorder: AudioRecorder, id: string, signal?: AbortSignal): Promise<SpeechCapture> {
  if (microphoneOwner) throw new SpeechRecordingError('Another recording is using the microphone.', 'microphone_busy');
  const owner = { id, recorder, capture: undefined as SpeechCapture | undefined };
  microphoneOwner = owner;
  let prepared = false;
  try {
    if (!await ensureMicrophonePermissionAsync()) throw new SpeechRecordingError('Recording canceled.', 'permission_denied');
    if (signal?.aborted) throw new SpeechRecordingError('Recording canceled.', 'recording_failed');
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    await recorder.prepareToRecordAsync(); prepared = true;
    if (signal?.aborted) throw new SpeechRecordingError('Recording canceled.', 'recording_failed');
    const preparedUri = Platform.OS === 'web' ? null : recorder.getStatus().url ?? recorder.uri;
    if (Platform.OS !== 'web' && !preparedUri) throw new SpeechRecordingError('Could not create an audio file.', 'recording_failed');
    const capture = Object.freeze({ id, recorderId: recorder.id, startedAt: Date.now(), preparedUri });
    owner.capture = capture;
    recorder.record({ forDuration: MAX_RECORDING_MS / 1000 });
    return capture;
  } catch (error) {
    if (prepared) await recorder.stop().catch(() => {});
    await restoreSpeechAudioMode();
    if (microphoneOwner === owner) microphoneOwner = null;
    throw error instanceof SpeechRecordingError ? error : new SpeechRecordingError('Could not start recording. Try again.', 'recording_failed');
  }
}
export async function stopLocalSpeechRecording(recorder: AudioRecorder, capture: SpeechCapture, terminal?: RecordingStatus): Promise<LocalSpeechRecording> {
  const owner = microphoneOwner;
  if (!owner || owner.capture !== capture || owner.recorder !== recorder) throw new SpeechRecordingError('This capture no longer owns the microphone.', 'recording_failed');
  let stopFailed = false;
  let status = { isRecording: true, durationMillis: 0 };
  try {
    try { status = recorder.getStatus(); } catch { /* The exact prepared file can still survive a media-service reset. */ }
    // A native duration limit or platform interruption may already have stopped this exact capture.
    if (!terminal?.isFinished && status.isRecording) await recorder.stop();
  } catch { stopFailed = true; }
  finally {
    await restoreSpeechAudioMode();
    if (microphoneOwner === owner) microphoneOwner = null;
  }
  const durationMs = Math.min(MAX_RECORDING_MS, Math.max(status.durationMillis || 0, Date.now() - capture.startedAt));
  // Expo can release its shared recorder during unmount while stop is settling.
  // The prepared native URI stays valid independently of that mutable object.
  const uri = terminal?.url ?? capture.preparedUri ?? recorder.uri;
  if (!uri || durationMs < MIN_RECORDING_MS) throw new SpeechRecordingError('Recording is too short.', 'empty_recording');
  // Native URI established during preparation is the only admissible file. Never scan Android Audio/.
  if (capture.preparedUri && uri !== capture.preparedUri) throw new SpeechRecordingError('Could not locate this exact recording.', 'recording_failed');
  let mimeType: string;
  let byteSize: number;
  if (Platform.OS === 'web') {
    const blob = await fetch(uri).then(response => response.blob());
    mimeType = blob.type; byteSize = blob.size;
  } else {
    const file = await FileSystem.getInfoAsync(uri).catch(() => null);
    if (!file?.exists || file.isDirectory) throw new SpeechRecordingError('Could not read this recording.', 'recording_failed');
    byteSize = file.size;
    mimeType = /\.wav$/i.test(uri) ? 'audio/wav' : /\.webm$/i.test(uri) ? 'audio/webm' : 'audio/mp4';
  }
  if (!byteSize || byteSize > MAX_SPEECH_BYTES || !speechExtension(mimeType)) throw new SpeechRecordingError(stopFailed ? 'The interrupted recording could not be recovered.' : 'The audio file is empty, too large, or unsupported.', 'recording_failed');
  return Object.freeze({ uri, mimeType, byteSize, durationMs });
}
export async function clearLocalSpeechRecording(recording: LocalSpeechRecording | null) {
  if (!recording) return;
  if (recording.uri.startsWith('blob:')) URL.revokeObjectURL(recording.uri);
  else if (Platform.OS !== 'web') await FileSystem.deleteAsync(recording.uri, { idempotent: true }).catch(() => {});
}
