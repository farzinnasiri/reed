export type ReedSpeechNative = {
  transcribe(requestId: string, uri: string): Promise<string>;
  cancel(requestId: string): Promise<void>;
};
