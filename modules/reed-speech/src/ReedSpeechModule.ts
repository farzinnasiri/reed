import type { ReedSpeechNative } from './ReedSpeech.types';

// Web has no on-device recognizer and offers no dictation.
const nativeSpeech: ReedSpeechNative | null = null;
export default nativeSpeech;
