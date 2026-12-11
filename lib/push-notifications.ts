import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import * as Application from 'expo-application';
import * as SecureStore from 'expo-secure-store';
import { router } from 'expo-router';
import { Platform } from 'react-native';
import { appPulseRoute, appYouRoute } from '@/components/home/app-routes';
import { getAppNotificationPermissionStatusAsync, requestAppNotificationPermissionsAsync } from '@/lib/background-alerts';
import { startClientWideEvent } from '@/lib/client-observability';
import { isNotificationReply } from '@/lib/notification-replies';

const CLIENT_INSTALL_ID_KEY = 'reed.push.clientInstallId.v1';
const REMOTE_NOTIFICATION_CHANNEL_ID = 'reed-updates-v1';

type RegisterDevice = (args: {
  appVersion?: string;
  clientInstallId: string;
  expoPushToken: string;
  platform: 'android' | 'ios';
}) => Promise<null>;

type DisableDevice = (args: {
  clientInstallId: string;
  reason: 'logout' | 'permission_denied' | 'user_disabled';
}) => Promise<null>;

type PushDeviceRegistrationStatus =
  | 'failed'
  | 'missing_project_id'
  | 'permission_denied'
  | 'registered'
  | 'unavailable_platform'
  | 'unavailable_web';

let responseHandlerInstalled = false;

export async function registerPushDeviceAsync({
  disableDevice,
  registerDevice,
  requestPermission = false,
}: {
  disableDevice: DisableDevice;
  registerDevice: RegisterDevice;
  /** True only for the Coach updates opt-in, never lifecycle/token registration. */
  requestPermission?: boolean;
}): Promise<PushDeviceRegistrationStatus> {
  const event = startClientWideEvent('push_device_registration', {
    'push.platform': Platform.OS,
  });

  try {
    if (Platform.OS === 'web') {
      event.end({ 'push.status': 'unavailable_web' });
      return 'unavailable_web';
    }
    if (Platform.OS !== 'android' && Platform.OS !== 'ios') {
      event.end({ 'push.status': 'unavailable_platform' });
      return 'unavailable_platform';
    }

    const clientInstallId = await getClientInstallIdAsync();
    event.set({ 'push.step': 'permission' });
    const permissionStatus = requestPermission
      ? await requestAppNotificationPermissionsAsync('coach_updates')
      : await getAppNotificationPermissionStatusAsync();
    event.set({ 'push.permission.status': permissionStatus });
    if (permissionStatus !== 'granted') {
      await disableDevice({ clientInstallId, reason: 'permission_denied' });
      event.end({ 'push.status': permissionStatus });
      return 'permission_denied';
    }

    if (Platform.OS === 'android') {
      event.set({ 'push.step': 'android_channel' });
      // eslint-plugin-import cannot read enums from the SDK 58 build output; both exist at runtime.
      /* eslint-disable import/namespace */
      await Notifications.setNotificationChannelAsync(REMOTE_NOTIFICATION_CHANNEL_ID, {
        importance: Notifications.AndroidImportance.DEFAULT,
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
        name: 'Reed updates',
        sound: 'default',
        vibrationPattern: [0, 250, 200, 250],
      });
      /* eslint-enable import/namespace */
    }

    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    if (!projectId) {
      console.info('[push-notifications] missing EAS project id');
      event.end({ 'push.status': 'missing_project_id' });
      return 'missing_project_id';
    }

    event.set({ 'push.step': 'expo_token' });
    const token = await Notifications.getExpoPushTokenAsync({ projectId });
    event.set({ 'push.step': 'convex_register' });
    await registerDevice({
      appVersion: Application.nativeApplicationVersion ?? Constants.expoConfig?.version,
      clientInstallId,
      expoPushToken: token.data,
      platform: Platform.OS,
    });

    installNotificationResponseHandler();
    event.end({ 'push.status': 'registered' });
    return 'registered';
  } catch (error) {
    event.fail(error, 'push_device_registration_failed');
    return 'failed';
  }
}

export async function disablePushDeviceAsync(disableDevice: DisableDevice, reason: 'logout' | 'user_disabled') {
  const event = startClientWideEvent('push_device_disable', {
    'push.platform': Platform.OS,
  });

  try {
    if (Platform.OS === 'web' || (Platform.OS !== 'android' && Platform.OS !== 'ios')) {
      event.end({ 'push.status': 'unavailable_platform' });
      return;
    }

    const clientInstallId = await getClientInstallIdAsync();
    await disableDevice({ clientInstallId, reason });
    event.end({ 'push.status': 'disabled' });
  } catch (error) {
    event.fail(error, 'push_device_disable_failed');
    throw new Error('Could not disable account notifications. Check your connection and try again.');
  }
}

function installNotificationResponseHandler() {
  if (responseHandlerInstalled) return;
  responseHandlerInstalled = true;

  Notifications.addNotificationResponseReceivedListener(response => {
    // Sent from the notification on iOS, so there is nowhere to go.
    if (Platform.OS === 'ios' && isNotificationReply(response)) return;
    const data = response.notification.request.content.data;
    const destination = getNotificationDestination(data);
    if (destination) {
      router.push(destination);
    }
  });
}

async function getClientInstallIdAsync() {
  const existing = await SecureStore.getItemAsync(CLIENT_INSTALL_ID_KEY);
  if (existing) return existing;

  const next = createClientInstallId();
  await SecureStore.setItemAsync(CLIENT_INSTALL_ID_KEY, next);
  return next;
}

function createClientInstallId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }

  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function getNotificationDestination(data: Notifications.NotificationContent['data']) {
  if (!data) return null;

  const screen = typeof data.screen === 'string' ? data.screen : null;

  // Goals live on the Map now.
  if (screen === 'goals' || screen === 'map') return '/(app)/map' as const;
  // Home was folded into Reed; Progress is the Pulse and Profile is the You sheet. Old payloads still route sensibly.
  if (screen === 'home' || screen === 'reed') return '/(app)/(tabs)/reed' as const;
  if (screen === 'profile' || screen === 'you') return appYouRoute;
  if (screen === 'progress') return appPulseRoute;
  if (screen === 'workout') return '/(app)/(tabs)/workout' as const;

  return null;
}
