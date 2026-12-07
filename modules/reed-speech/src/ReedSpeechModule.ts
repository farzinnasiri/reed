import type { ReedSpeechNative } from './ReedSpeech.types';

// Web and Android retain the cloud transcriber and never load an Apple module.
const nativeSpeech: ReedSpeechNative | null = null;
export default nativeSpeech;
