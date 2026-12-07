import { parseTranscriptionResponse } from './transcription-response';
import { appEnv } from '@/lib/env';
import { startClientWideEvent } from '@/lib/client-observability';
import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import type { LocalSpeechRecording } from './audio-recording';
import { abortableDelay, deadline, withAbort } from './abort';
import { MAX_SPEECH_BYTES, SPEECH_ATTEMPT_TIMEOUT_MS, SPEECH_JOB_DEADLINE_MS, speechExtension } from './limits';
import { readSpeechBlob } from './journal-storage';
import { transcribeOnDevice } from './on-device-transcription';

export type SpeechTranscriptionActor = 'chat' | 'session_notes' | 'onboarding_notes';
export type SpeechTranscriptionResponse = { text: string; rawText?: string; formatting?: 'not_requested' | 'complete' | 'fallback' };
const SAFE_CODES = new Set(['configuration', 'empty_audio', 'empty_transcript', 'provider', 'too_large', 'unauthorized', 'bad_request', 'unsupported_media', 'local_audio_read', 'retryable', 'deadline', 'rate_limited', 'transcription_failed']);
// Rate limits fail straight to the user's retry: an automatic retry seconds later only spends more quota.
const PERMANENT = new Set(['rate_limited', 'configuration', 'empty_audio', 'empty_transcript', 'provider', 'too_large', 'unauthorized', 'bad_request', 'unsupported_media', 'local_audio_read']);
export class SpeechTranscriptionError extends Error {
  constructor(message: string, public code: string, public retryable: boolean) { super(message); this.name = 'SpeechTranscriptionError'; }
}
type Input = { actor: SpeechTranscriptionActor; getToken: () => Promise<string | null>; recording: LocalSpeechRecording; clipId?: string; signal?: AbortSignal };

export async function transcribeLocalSpeechRecording(args: Input): Promise<SpeechTranscriptionResponse> {
  const event = startClientWideEvent('speech.transcription', { 'speech.actor': args.actor, 'speech.duration_ms': Math.round(args.recording.durationMs), 'speech.mime_type': args.recording.mimeType });
  const total = deadline(args.signal, SPEECH_JOB_DEADLINE_MS);
  try {
    if (Platform.OS === 'ios') {
      await validateNativeRecording(args.recording, total.signal);
      const text = await transcribeOnDevice(args.recording, total.signal);
      if (text) {
        event.end({ 'speech.engine': 'apple_on_device' });
        return { text, rawText: text, formatting: 'not_requested' };
      }
    }
    // Web/Android, older iOS clients, unsupported locales and local failures retain cloud retries.
    if (total.signal.aborted) throw total.signal.reason;
    event.set({ 'speech.engine': 'cloud' });
    for (let attempt = 0; attempt < 3; attempt++) {
      const bounded = deadline(total.signal, SPEECH_ATTEMPT_TIMEOUT_MS);
      try {
        event.set({ 'speech.attempt': attempt + 1 });
        const result = await withAbort(transcribeOnce(args, bounded.signal), bounded.signal);
        event.end({ 'speech.attempts': attempt + 1, 'speech.formatting_fallback': result.formatting === 'fallback' });
        return result;
      } catch (error) {
        const normalized = normalizeError(error, args.signal?.aborted ? 'canceled' : total.signal.aborted || bounded.signal.aborted ? 'deadline' : undefined);
        if (args.signal?.aborted || total.signal.aborted || !normalized.retryable || attempt === 2) throw normalized;
      } finally { bounded.dispose(); }
      await abortableDelay(Math.round((700 * 2 ** attempt) * (0.8 + Math.random() * 0.4)), total.signal);
    }
    throw new SpeechTranscriptionError('Could not transcribe audio.', 'transcription_failed', true);
  } catch (error) {
    const safe = normalizeError(error, args.signal?.aborted ? 'canceled' : total.signal.aborted ? 'deadline' : undefined);
    event.fail(safe, `speech_transcription_${safe.code}`, { 'speech.error_code': safe.code, 'speech.retryable': safe.retryable });
    throw safe;
  } finally { total.dispose(); }
}
async function transcribeOnce(args: Input, signal: AbortSignal): Promise<SpeechTranscriptionResponse> {
  if (!appEnv.convexSiteUrl) throw new SpeechTranscriptionError('Speech transcription is unavailable for this build.', 'configuration', false);
  const token = await withAbort(args.getToken(), signal); // Refresh for every attempt, never persist a token.
  if (!token) throw new SpeechTranscriptionError('Sign in to transcribe your saved clip.', 'unauthorized', false);
  const extension = speechExtension(args.recording.mimeType);
  if (!extension) throw new SpeechTranscriptionError('This audio format is not supported.', 'unsupported_media', false);
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': args.recording.mimeType,
    'X-Reed-Speech-Actor': args.actor, 'X-Reed-Speech-Filename': `speech.${extension}`, 'X-Reed-Speech-Clip': args.clipId ?? 'legacy' };
  let response: { ok: boolean; status: number; json(): Promise<unknown> };
  if (Platform.OS === 'web') {
    const audio = await withAbort(readSpeechBlob(args.recording.uri, signal), signal);
    validateSize(audio.size);
    response = await fetch(`${appEnv.convexSiteUrl}/speech/transcribe`, { method: 'POST', body: audio, headers, signal });
  } else {
    await validateNativeRecording(args.recording, signal);
    const task = FileSystem.createUploadTask(`${appEnv.convexSiteUrl}/speech/transcribe`, args.recording.uri, {
      headers, httpMethod: 'POST', uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
      sessionType: FileSystem.FileSystemSessionType.FOREGROUND,
    });
    const abort = () => { void task.cancelAsync().catch(() => {}); };
    signal.addEventListener('abort', abort, { once: true });
    try {
      if (signal.aborted) { abort(); throw signal.reason; }
      const uploaded = await withAbort(task.uploadAsync(), signal);
      if (!uploaded) throw new SpeechTranscriptionError('Audio upload was interrupted.', 'network', true);
      response = { ok: uploaded.status >= 200 && uploaded.status < 300, status: uploaded.status,
        json: async () => JSON.parse(uploaded.body || '{}') as unknown };
    } finally { signal.removeEventListener('abort', abort); }
  }
  const payload = parseTranscriptionResponse(await withAbort(response.json().catch(() => null), signal));
  if (!response.ok) {
    const code = payload?.code && SAFE_CODES.has(payload.code) ? payload.code : 'transcription_failed';
    const retryable = !PERMANENT.has(code) && (response.status === 408 || response.status === 409 || response.status === 429 || response.status >= 500);
    // Messages are ours; never render a server/proxy/provider body as an error.
    throw new SpeechTranscriptionError(code === 'unauthorized' ? 'Sign in to retry your saved clip.' : code === 'configuration' ? 'Speech transcription is temporarily unavailable.'
      : code === 'too_large' ? 'The recording exceeds the 12 MiB limit.' : code === 'empty_transcript' ? 'No speech was detected.' : 'Could not transcribe this clip. Retry or discard it.', code, retryable);
  }
  if (!payload?.text?.trim()) throw new SpeechTranscriptionError('No speech was detected.', 'empty_transcript', false);
  return { text: payload.text.trim(), rawText: payload.rawText?.trim() ?? payload.text.trim(), formatting: payload.formatting };
}
async function validateNativeRecording(recording: LocalSpeechRecording, signal: AbortSignal) {
  if (!speechExtension(recording.mimeType)) throw new SpeechTranscriptionError('This audio format is not supported.', 'unsupported_media', false);
  const info = await withAbort(FileSystem.getInfoAsync(recording.uri), signal);
  if (!info.exists || info.isDirectory) throw new SpeechTranscriptionError('The saved audio could not be read.', 'local_audio_read', false);
  validateSize(info.size);
}
function validateSize(size: number) {
  if (size <= 0) throw new SpeechTranscriptionError('The recording is empty.', 'empty_audio', false);
  if (size > MAX_SPEECH_BYTES) throw new SpeechTranscriptionError('The recording exceeds the 12 MiB limit.', 'too_large', false);
}
function normalizeError(error: unknown, code?: string) {
  if (code) return new SpeechTranscriptionError(code === 'canceled' ? 'Transcription paused. Your clip is kept.' : 'Transcription timed out. Your clip is kept for retry.', code, code !== 'canceled');
  if (error instanceof SpeechTranscriptionError) return error;
  return new SpeechTranscriptionError('Network error. Your clip is kept for retry.', 'network', true);
}
