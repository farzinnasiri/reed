import nativeSpeech from '@/modules/reed-speech';
import type { LocalSpeechRecording } from './audio-recording';
import { deadline, withAbort } from './abort';
import { newSpeechId } from './dictation-session';
import { SPEECH_LOCAL_ATTEMPT_TIMEOUT_MS } from './limits';

/** A null result chooses the cloud fallback. User/account cancellation must never upload. */
export async function transcribeOnDevice(recording: LocalSpeechRecording, signal: AbortSignal): Promise<string | null> {
  if (signal.aborted) throw signal.reason;
  if (!nativeSpeech) return null;
  const native = nativeSpeech;
  const bounded = deadline(signal, SPEECH_LOCAL_ATTEMPT_TIMEOUT_MS);
  // A fresh id per attempt prevents an old cancel from stopping the retry of the same clip.
  const id = newSpeechId();
  const cancel = () => { void native.cancel(id).catch(() => {}); };
  bounded.signal.addEventListener('abort', cancel, { once: true });
  try {
    if (bounded.signal.aborted) throw bounded.signal.reason;
    const result = await withAbort(native.transcribe(id, recording.uri), bounded.signal);
    if (signal.aborted) throw signal.reason;
    return typeof result === 'string' ? result.trim() || null : null;
  } catch {
    if (signal.aborted) throw signal.reason;
    return null;
  } finally {
    bounded.signal.removeEventListener('abort', cancel);
    bounded.dispose();
  }
}
