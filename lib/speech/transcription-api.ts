import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import { startClientWideEvent } from '@/lib/client-observability';
import type { LocalSpeechRecording } from './audio-recording';
import { deadline, withAbort } from './abort';
import { isDictationSupported } from './dictation-support';
import { MAX_SPEECH_BYTES, SPEECH_JOB_DEADLINE_MS, speechExtension } from './limits';
import { transcribeOnDevice } from './on-device-transcription';

export type SpeechTranscriptionActor = 'chat' | 'session_notes' | 'onboarding_notes';
/** `rawText` differs from `text` only in journals saved before dictation moved on-device. */
export type SpeechTranscriptionResponse = { text: string; rawText?: string };

const UNAVAILABLE = "On-device dictation isn't available on this device.";
const FAILED = 'Could not transcribe this clip. Retry or discard it.';
/** Stable codes from modules/reed-speech. Platform error text never reaches the UI. */
const NATIVE_ERRORS: Record<string, [code: string, message: string, retryable: boolean]> = {
  ERR_LOCAL_SPEECH_UNAVAILABLE: ['unavailable', UNAVAILABLE, false],
  ERR_LOCAL_SPEECH_EMPTY: ['empty_transcript', 'No speech was detected.', false],
  ERR_LOCAL_SPEECH_MODEL_DOWNLOADING: ['model_downloading', 'Your phone is getting its speech model ready. Retry this clip in a minute.', true],
  ERR_LOCAL_SPEECH_BUSY: ['busy', 'On-device dictation is busy. Retry this clip.', true],
  ERR_LOCAL_SPEECH_FAILED: ['transcription_failed', FAILED, true],
};

class SpeechTranscriptionError extends Error {
  /** Authored copy, safe to show; never a platform message. */
  readonly userMessage: string;
  constructor(message: string, public code: string, public retryable: boolean) {
    super(message); this.name = 'SpeechTranscriptionError'; this.userMessage = message;
  }
}
type Input = { actor: SpeechTranscriptionActor; recording: LocalSpeechRecording; signal?: AbortSignal };

/** On-device only. No audio, transcript or token is ever sent to a server. */
export async function transcribeLocalSpeechRecording(args: Input): Promise<SpeechTranscriptionResponse> {
  const event = startClientWideEvent('speech.transcription', {
    'speech.actor': args.actor, 'speech.duration_ms': Math.round(args.recording.durationMs), 'speech.mime_type': args.recording.mimeType,
    'speech.engine': Platform.OS === 'ios' ? 'apple_on_device' : Platform.OS === 'android' ? 'android_on_device' : 'none',
  });
  const total = deadline(args.signal, SPEECH_JOB_DEADLINE_MS);
  try {
    if (!isDictationSupported()) throw new SpeechTranscriptionError(UNAVAILABLE, 'unavailable', false);
    await validateNativeRecording(args.recording, total.signal);
    const text = await transcribeOnDevice(args.recording, total.signal);
    if (!text) throw new SpeechTranscriptionError('No speech was detected.', 'empty_transcript', false);
    event.end();
    return { text };
  } catch (error) {
    const safe = normalizeError(error, args.signal?.aborted ? 'canceled' : total.signal.aborted ? 'deadline' : undefined);
    event.fail(safe, `speech_transcription_${safe.code}`, { 'speech.error_code': safe.code, 'speech.retryable': safe.retryable });
    throw safe;
  } finally { total.dispose(); }
}
async function validateNativeRecording(recording: LocalSpeechRecording, signal: AbortSignal) {
  if (!speechExtension(recording.mimeType)) throw new SpeechTranscriptionError('This audio format is not supported.', 'unsupported_media', false);
  const info = await withAbort(FileSystem.getInfoAsync(recording.uri), signal);
  if (!info.exists || info.isDirectory) throw new SpeechTranscriptionError('The saved audio could not be read.', 'local_audio_read', false);
  if (info.size <= 0) throw new SpeechTranscriptionError('The recording is empty.', 'empty_audio', false);
  if (info.size > MAX_SPEECH_BYTES) throw new SpeechTranscriptionError('The recording exceeds the 12 MiB limit.', 'too_large', false);
}
function normalizeError(error: unknown, code?: string) {
  if (code) return new SpeechTranscriptionError(code === 'canceled' ? 'Transcription paused. Your clip is kept.' : 'Transcription timed out. Your clip is kept for retry.', code, code !== 'canceled');
  if (error instanceof SpeechTranscriptionError) return error;
  const native = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? NATIVE_ERRORS[error.code] : undefined;
  return native ? new SpeechTranscriptionError(native[1], native[0], native[2]) : new SpeechTranscriptionError(FAILED, 'transcription_failed', true);
}
