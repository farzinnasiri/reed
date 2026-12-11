import { requireOptionalNativeModule } from 'expo';
import type { ReedReplyNative } from './ReedReply.types';

// iOS only: Android opens the app to send. A build made before this module existed resolves null
// and gets no Reply button.
export default requireOptionalNativeModule<ReedReplyNative>('ReedReply');
