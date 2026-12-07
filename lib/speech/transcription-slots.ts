import { MAX_TRANSCRIPTION_JOBS } from './limits';
import { withAbort } from './abort';

let active = 0;
const waiting: { enter: () => void; cancel: () => void; signal: AbortSignal }[] = [];
/** Shared by chat and both note editors. Microphone capture never waits for these slots. */
export async function withTranscriptionSlot<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  await new Promise<void>((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    const entry = {
      signal,
      enter() { signal.removeEventListener('abort', entry.cancel); active++; resolve(); },
      cancel() {
        const index = waiting.indexOf(entry); if (index >= 0) waiting.splice(index, 1);
        reject(signal.reason);
      },
    };
    if (active < MAX_TRANSCRIPTION_JOBS) entry.enter();
    else { waiting.push(entry); signal.addEventListener('abort', entry.cancel, { once: true }); }
  });
  try {
    if (signal.aborted) throw signal.reason;
    return await withAbort(work(), signal);
  } finally {
    active--;
    while (active < MAX_TRANSCRIPTION_JOBS && waiting.length) {
      const entry = waiting.shift()!;
      if (entry.signal.aborted) entry.cancel(); else entry.enter();
    }
  }
}
