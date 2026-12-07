/**
 * Transcribes one saved local recording with the phone's own speech model. Rejections carry a
 * stable code: ERR_LOCAL_SPEECH_UNAVAILABLE, _EMPTY, _MODEL_DOWNLOADING, _BUSY, _FAILED or _CANCELED.
 */
export type ReedSpeechNative = {
  transcribe(requestId: string, uri: string): Promise<string>;
  cancel(requestId: string): Promise<void>;
};
