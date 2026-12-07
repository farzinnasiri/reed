import { requireOptionalNativeModule } from 'expo';
import type { ReedSpeechNative } from './ReedSpeech.types';

// An older installed client can still dictate through the cloud until it is rebuilt.
export default requireOptionalNativeModule<ReedSpeechNative>('ReedSpeech');
