/** Shared admission budget. 128 kbps AAC at 10:30 is about 10.1 MB. */
export const MAX_SPEECH_BYTES = 12 * 1024 * 1024;
export const RECORDING_WARNING_MS = 5 * 60_000;
export const RECORDING_FINAL_WARNING_MS = 10 * 60_000;
export const MAX_RECORDING_MS = 10.5 * 60_000;
// Bounds one on-device attempt, including first-use speech model installation.
export const SPEECH_JOB_DEADLINE_MS = 240_000;
export const MAX_TRANSCRIPTION_JOBS = 2;
export const MAX_PENDING_CLIPS = 12;

export const SPEECH_MEDIA = {
  'audio/mp4': 'm4a',
  'audio/m4a': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/webm': 'webm',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg',
  'audio/flac': 'flac',
} as const;
export function speechExtension(mime: string): string | null {
  return SPEECH_MEDIA[mime.split(';')[0].trim().toLowerCase() as keyof typeof SPEECH_MEDIA] ?? null;
}
