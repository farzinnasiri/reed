import * as Audio from 'expo-audio';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import { appPermissionCoordinator } from './permission-runtime';

/** Only call from the user's Dictate action. No permission results are cached. */
export async function ensureMicrophonePermissionAsync(): Promise<boolean> {
  // Web offers no dictation. Never touch expo-audio there: its web status check can prompt.
  if (Platform.OS === 'web') return false;
  return appPermissionCoordinator.ensure('microphone', {
    get: Audio.getRecordingPermissionsAsync,
    request: Audio.requestRecordingPermissionsAsync,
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
