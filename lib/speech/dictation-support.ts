import { Platform } from 'react-native';

/**
 * Dictation uses only the phone's own speech models; audio never leaves the device.
 * Web has no on-device recognizer, so it offers no dictation at all.
 */
export function isDictationSupported() {
  return Platform?.OS === 'ios' || Platform?.OS === 'android';
}
