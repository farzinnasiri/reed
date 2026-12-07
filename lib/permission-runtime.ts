import { AppState, Linking } from 'react-native';
import { createPermissionCoordinator, type PermissionKind } from './permission-coordinator';
import { presentPermissionPromptAsync } from './permission-prompts';

const listeners = new Set<(kind: PermissionKind) => void>();
export function subscribePermissionChanges(listener: (kind: PermissionKind) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function notifyPermissionChanged(kind: PermissionKind) {
  listeners.forEach(listener => listener(kind));
}
export const appPermissionCoordinator = createPermissionCoordinator({
  isActive: () => AppState.currentState === 'active',
  openSettings: () => Linking.openSettings(),
  present: presentPermissionPromptAsync,
  onChange: notifyPermissionChanged,
});
