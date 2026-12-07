import type { PermissionKind } from './permission-coordinator';

export type PermissionPrompt = {
  kind: PermissionKind;
  reason: 'retry' | 'denied' | 'blocked' | 'unavailable';
  browser?: boolean;
  context?: 'rest_timer' | 'coach_updates';
};
export type PermissionPromptChoice = 'continue' | 'settings' | 'cancel';
type Presenter = (prompt: PermissionPrompt) => Promise<PermissionPromptChoice>;
let presenter: Presenter | null = null;

export function installPermissionPromptPresenter(next: Presenter) {
  presenter = next;
  return () => { if (presenter === next) presenter = null; };
}

export function presentPermissionPromptAsync(prompt: PermissionPrompt): Promise<PermissionPromptChoice> {
  return presenter?.(prompt) ?? Promise.resolve('cancel');
}

export function permissionPromptCopy(prompt: PermissionPrompt) {
  const feature = {
    microphone: {
      title: 'Dictate a note',
      benefit: 'Reed uses the microphone to turn your spoken note into editable text.',
      fallback: 'You can keep typing instead.', cancel: 'Keep typing', permission: 'Microphone',
    },
    camera: {
      title: 'Take a photo',
      benefit: 'Reed uses the camera for photos you choose to attach.',
      fallback: 'You can choose an image from Photos or Files instead.',
      cancel: 'Choose another way', permission: 'Camera',
    },
    camera_storage: {
      title: 'Save the camera photo',
      benefit: 'On this Android version, the system camera needs storage access to return your photo to Reed.',
      fallback: 'You can choose an image from Photos or Files instead.',
      cancel: 'Choose another way', permission: 'Storage',
    },
    notifications: {
      title: prompt.context === 'rest_timer' ? 'Rest alerts' : 'Coach updates',
      benefit: prompt.context === 'rest_timer'
        ? 'Notifications let Reed alert you when rest ends while the app is in the background.'
        : 'Notifications let Reed send coaching updates when you are away from the app.',
      fallback: prompt.context === 'rest_timer'
        ? 'Your timer still works with Reed open.' : 'You can still read your updates in Reed.',
      cancel: 'Keep alerts off', permission: 'Notifications',
    },
  }[prompt.kind];
  const body = prompt.reason === 'blocked'
    ? prompt.browser
      ? `Microphone access is off for this site. You can change it in your browser's site settings. ${feature.fallback}`
      : `${feature.permission} access is off for Reed. You can change it in your device settings. ${feature.fallback}`
    : prompt.reason === 'unavailable'
      ? `Reed could not access ${feature.permission.toLowerCase()} on this device. ${feature.fallback}`
      : prompt.reason === 'denied'
        ? `${feature.permission} access was not granted. ${feature.fallback}${prompt.browser ? ' You can check microphone access in your browser\'s site settings before trying again.' : ''}`
        : `${feature.benefit} ${feature.fallback}`;
  return {
    title: feature.title, body,
    primary: prompt.reason === 'retry' ? 'Continue'
      : prompt.reason === 'blocked' && !prompt.browser ? 'Open settings' : null,
    cancel: feature.cancel,
  };
}
