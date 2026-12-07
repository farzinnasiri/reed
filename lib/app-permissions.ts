import * as Audio from 'expo-audio';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import type { PermissionSnapshot } from './permission-coordinator';
import { appPermissionCoordinator } from './permission-runtime';

/** Only call from the user's Dictate action. No permission results are cached. */
export function ensureMicrophonePermissionAsync(): Promise<boolean> {
  return appPermissionCoordinator.ensure('microphone', {
    get: Platform.OS === 'web' ? getWebMicrophonePermissionAsync : Audio.getRecordingPermissionsAsync,
    request: Audio.requestRecordingPermissionsAsync,
    browser: Platform.OS === 'web',
    explainRetry: Platform.OS === 'android',
  });
}

/** Web uses a file input with capture; it must open directly from the user's tap. */
export async function ensureCameraPermissionAsync(): Promise<boolean> {
  if (Platform.OS === 'web') return true;
  const granted = await appPermissionCoordinator.ensure('camera', {
    get: ImagePicker.getCameraPermissionsAsync,
    request: ImagePicker.requestCameraPermissionsAsync,
    explainRetry: Platform.OS === 'android',
  });
  if (!granted) return false;

  // Expo's camera launcher requires WRITE_EXTERNAL_STORAGE before Android 10.
  // The image/library and file pickers never need it. Native config caps it at API 28.
  if (Platform.OS === 'android' && Number(Platform.Version) < 29) {
    return appPermissionCoordinator.ensure('camera_storage', {
      get: () => ImagePicker.getMediaLibraryPermissionsAsync(true),
      request: () => ImagePicker.requestMediaLibraryPermissionsAsync(true),
      explainRetry: true,
    });
  }
  return true;
}

// expo-audio's web status-check fallback calls getUserMedia and may prompt.
async function getWebMicrophonePermissionAsync(): Promise<PermissionSnapshot> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('Microphone unavailable');
  }
  try {
    const result = await navigator.permissions.query({ name: 'microphone' as PermissionName });
    return {
      granted: result.state === 'granted',
      canAskAgain: result.state !== 'denied',
      status: result.state === 'prompt' ? 'undetermined' : result.state,
    };
  } catch {
    // Some browsers do not implement this query. Only a Dictate action requests.
    return { granted: false, canAskAgain: true, status: 'undetermined' };
  }
}
