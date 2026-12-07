import nativeSpeech from '@/modules/reed-speech';
import type { LocalSpeechRecording } from './audio-recording';
import { withAbort } from './abort';
import { newSpeechId } from './dictation-session';

/** Recognition stays on this device. Native failures keep their stable `ERR_LOCAL_SPEECH_*` code. */
export async function transcribeOnDevice(recording: LocalSpeechRecording, signal: AbortSignal): Promise<string> {
  if (signal.aborted) throw signal.reason;
  // A client built before the native module existed has no recognizer to call.
  if (!nativeSpeech) throw Object.assign(new Error('On-device speech module missing'), { code: 'ERR_LOCAL_SPEECH_UNAVAILABLE' });
  const native = nativeSpeech;
  // A fresh id per attempt prevents an old cancel from stopping the retry of the same clip.
  const id = newSpeechId();
  const cancel = () => { void native.cancel(id).catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const result = await withAbort(native.transcribe(id, recording.uri), signal);
    return typeof result === 'string' ? result.trim() : '';
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}
