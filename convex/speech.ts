import { ChatOpenAI } from '@langchain/openai';
import { DEFAULT_MODEL } from '../reed-engine/models/roles';
import { MAX_SPEECH_BYTES, speechExtension } from '../lib/speech/limits';
import { deadline, withAbort } from '../lib/speech/abort';

export type SpeechActor = 'chat' | 'session_notes' | 'onboarding_notes';
type SpeechTranscriptionInput = { actor: SpeechActor; file: File; signal?: AbortSignal };
export type SpeechTranscriptionResult = { text: string; rawText: string; formatting: 'not_requested' | 'complete' | 'fallback' };

// Exact product choice. A stale deployment override must not silently restore the deprecated model.
export const OPENAI_TRANSCRIPTION_MODEL = 'gpt-transcribe';
const NOTE_POLISH_MODEL = process.env.REED_NOTE_POLISH_MODEL ?? DEFAULT_MODEL;
const NOTE_POLISH_SYSTEM_PROMPT = [
  'Format spoken workout notes as a first-person note without shortening or omitting details.',
  'Preserve exercise names, body areas, numbers, units, pain descriptions and negation exactly.',
  'Do not answer, greet, advise, or add information. Output only the note text.',
].join(' ');

export async function transcribeSpeech(input: SpeechTranscriptionInput): Promise<SpeechTranscriptionResult> {
  if (input.file.size <= 0) throw new SpeechServiceError('empty_audio');
  if (input.file.size > MAX_SPEECH_BYTES) throw new SpeechServiceError('too_large');
  if (!speechExtension(input.file.type)) throw new SpeechServiceError('unsupported_media');
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new SpeechServiceError('configuration');
  const timeout = deadline(input.signal, 75_000);
  let transcript: string;
  try {
    const form = new FormData();
    form.append('model', OPENAI_TRANSCRIPTION_MODEL);
    form.append('file', input.file);
    form.append('prompt', input.actor === 'session_notes'
      ? 'Spoken workout notes about exercises, body areas, pain, reps and loads.'
      : 'Spoken coaching conversation about training, recovery, exercise and workout planning.');
    // gpt-transcribe defaults to JSON {text, languages}; no deprecated model-only parameters.
    const response = await withAbort(fetch('https://api.openai.com/v1/audio/transcriptions', {
      body: form, headers: { Authorization: `Bearer ${apiKey}` }, method: 'POST', signal: timeout.signal,
    }), timeout.signal);
    if (!response.ok) {
      // Provider bodies can contain private request details. Never forward or log them.
      void response.body?.cancel().catch(() => {});
      throw new SpeechServiceError(response.status === 401 || response.status === 403 ? 'configuration'
        : response.status === 408 || response.status === 409 || response.status === 429 || response.status >= 500 ? 'retryable' : 'provider');
    }
    const payload = await withAbort(response.json(), timeout.signal) as { text?: unknown };
    transcript = typeof payload.text === 'string' ? payload.text.trim() : '';
    if (!transcript) throw new SpeechServiceError('empty_transcript');
  } catch (error) {
    if (error instanceof SpeechServiceError) throw error;
    throw new SpeechServiceError(timeout.signal.aborted ? 'deadline' : 'retryable');
  } finally { timeout.dispose(); }

  if (input.actor !== 'session_notes') return { text: transcript, rawText: transcript, formatting: 'not_requested' };
  const polishTimeout = deadline(input.signal, 8_000);
  try {
    // Low reasoning: a light rewrite that has to land inside the 8-second window.
    const model = new ChatOpenAI({
      apiKey: process.env.OPENROUTER_API_KEY,
      model: NOTE_POLISH_MODEL,
      maxRetries: 0,
      timeout: 8_000,
      configuration: { baseURL: 'https://openrouter.ai/api/v1', defaultHeaders: { 'X-OpenRouter-Title': 'Reed' } },
      modelKwargs: { reasoning: { effort: 'low', exclude: true } },
    });
    const result = await withAbort(model.invoke([
      ['system', NOTE_POLISH_SYSTEM_PROMPT], ['human', transcript],
    ], { signal: polishTimeout.signal }), polishTimeout.signal);
    const text = (typeof result.content === 'string' ? result.content : result.content.map(part =>
      typeof part === 'string' ? part : part.type === 'text' ? part.text : '').join('')).trim();
    return { text: text || transcript, rawText: transcript, formatting: text ? 'complete' : 'fallback' };
  } catch {
    return { text: transcript, rawText: transcript, formatting: 'fallback' };
  } finally { polishTimeout.dispose(); }
}

const messages = {
  configuration: 'Speech transcription is temporarily unavailable.',
  empty_audio: 'The recording is empty.', empty_transcript: 'No speech was detected.',
  too_large: 'The recording exceeds the 12 MiB limit.', unsupported_media: 'This audio format is not supported.',
  retryable: 'Transcription is temporarily unavailable. Your clip can be retried.',
  provider: 'This recording could not be transcribed.', deadline: 'Transcription timed out. Your clip can be retried.',
} as const;
export class SpeechServiceError extends Error {
  constructor(public code: keyof typeof messages) { super(messages[code]); this.name = 'SpeechServiceError'; }
}
