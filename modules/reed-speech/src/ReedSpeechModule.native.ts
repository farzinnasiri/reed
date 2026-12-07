import { requireOptionalNativeModule } from 'expo';
import type { ReedSpeechNative } from './ReedSpeech.types';

// iOS and Android. A client built before this module existed resolves null and reports dictation as unavailable.
export default requireOptionalNativeModule<ReedSpeechNative>('ReedSpeech');
