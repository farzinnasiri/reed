import { AppState, Platform } from 'react-native';
import { appPermissionCoordinator } from './permission-runtime';

export type ScheduledAlertPermissionStatus = 'granted' | 'permission_denied' | 'unavailable';
export type ScheduledAlertStatus = 'scheduled' | 'expired' | ScheduledAlertPermissionStatus;

export type ScheduledAlertDefinition<Payload> = {
  androidChannelId: string;
  androidChannelName: string;
  foregroundManaged?: boolean;
  /** iOS only. `timeSensitive` needs the matching entitlement in app.config.ts. */
  iosInterruptionLevel?: 'active' | 'timeSensitive';
  sound: 'default' | string | null;
  vibrationPattern?: number[];
  buildContent: (payload: Payload) => {
    body: string;
    title: string;
  };
};

type NotificationModule = typeof import('expo-notifications');
type NotificationPermissionStatus = Awaited<ReturnType<NotificationModule['getPermissionsAsync']>>;

let configuredNotificationHandler = false;
let notificationsModulePromise: Promise<NotificationModule | null> | null = null;
const activeNotificationIdsByChannel = new Map<string, string>();

function logScheduledAlert(message: string, details?: Record<string, unknown>) {
  console.info('[background-alerts]', message, details ?? {});
}

async function getNotificationsModule() {
  if (Platform.OS === 'web') {
    return null;
  }

  if (!notificationsModulePromise) {
    notificationsModulePromise = import('expo-notifications');
  }

  return notificationsModulePromise;
}

async function configureNotificationHandlerOnce() {
  const Notifications = await getNotificationsModule();
  if (!Notifications) {
    return false;
  }

  if (configuredNotificationHandler) {
    return true;
  }

  configuredNotificationHandler = true;
  Notifications.setNotificationHandler({
    handleNotification: async notification => ({
      shouldPlaySound: !(AppState.currentState === 'active' && notification.request.content.data?.foregroundManaged === true),
      shouldSetBadge: false,
      shouldShowBanner: AppState.currentState !== 'active',
      shouldShowList: AppState.currentState !== 'active',
    }),
  });

  return true;
}

export async function ensureScheduledAlertPermissionsAsync<Payload>(
  definition: ScheduledAlertDefinition<Payload>,
): Promise<ScheduledAlertPermissionStatus> {
  const Notifications = await getNotificationsModule();
  if (!Notifications) {
    return 'unavailable';
  }

  const handlerReady = await configureNotificationHandlerOnce();
  if (!handlerReady) {
    return 'unavailable';
  }

  if (Platform.OS === 'android') {
    logScheduledAlert('ensure-channel', {
      channelId: definition.androidChannelId,
      platform: Platform.OS,
      sound: definition.sound ?? undefined,
    });
    await Notifications.setNotificationChannelAsync(definition.androidChannelId, {
      importance: Notifications.AndroidImportance.MAX,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      name: definition.androidChannelName,
      sound: definition.sound,
      vibrationPattern: definition.vibrationPattern ?? [0, 250, 200, 250],
    });
  }

  // Scheduling, restoration and lifecycle effects may check access, never ask.
  return getAppNotificationPermissionStatusAsync();
}

/** Explicit alerts opt-in only. Callers must not use this during registration or scheduling. */
export async function requestAppNotificationPermissionsAsync(
  context: 'coach_updates' | 'rest_timer' = 'coach_updates',
): Promise<ScheduledAlertPermissionStatus> {
  const Notifications = await getNotificationsModule();
  if (!Notifications) return 'unavailable';
  const granted = await appPermissionCoordinator.ensure('notifications', {
    get: async () => {
      const permission = await Notifications.getPermissionsAsync();
      return { ...permission, granted: isNotificationPermissionGranted(permission) };
    },
    request: async () => {
      // Android 13 needs a channel before requesting notification access.
      // This generic channel is also used for remote coach updates.
      if (Platform.OS === 'android') {
        await Notifications.setNotificationChannelAsync('reed-updates-v1', {
          importance: Notifications.AndroidImportance.DEFAULT,
          name: 'Reed updates',
          sound: 'default',
        });
      }
      const permission = await Notifications.requestPermissionsAsync({
        ios: { allowAlert: true, allowBadge: false, allowSound: true },
      });
      return { ...permission, granted: isNotificationPermissionGranted(permission) };
    },
    explainRetry: Platform.OS === 'android',
    context,
  });
  return granted ? 'granted' : 'permission_denied';
}

export async function scheduleBackgroundAlertAsync<Payload>({
  definition,
  fireAt,
  payload,
}: {
  definition: ScheduledAlertDefinition<Payload>;
  fireAt: number;
  payload: Payload;
}): Promise<{ notificationId: string | null; status: ScheduledAlertStatus }> {
  const Notifications = await getNotificationsModule();
  if (!Notifications) {
    return { notificationId: null, status: 'unavailable' };
  }

  const permissionStatus = await ensureScheduledAlertPermissionsAsync(definition);
  if (permissionStatus !== 'granted') {
    return { notificationId: null, status: permissionStatus };
  }

  const content = definition.buildContent(payload);
  await clearBackgroundAlertDefinitionAsync(definition);
  const seconds = Math.ceil((fireAt - Date.now()) / 1000);
  if (seconds <= 0) return { notificationId: null, status: 'expired' };
  const notificationId = await Notifications.scheduleNotificationAsync({
    content: {
      body: content.body,
      sound: definition.sound ?? false,
      title: content.title,
      interruptionLevel: definition.iosInterruptionLevel,
      data: { foregroundManaged: definition.foregroundManaged === true },
    },
    trigger: {
      channelId: Platform.OS === 'android' ? definition.androidChannelId : undefined,
      seconds,
      type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
    },
  });
  activeNotificationIdsByChannel.set(definition.androidChannelId, notificationId);
  logScheduledAlert('scheduled', {
    channelId: definition.androidChannelId,
    notificationId,
    seconds,
  });

  return { notificationId, status: 'scheduled' };
}

export async function showImmediateBackgroundAlertAsync<Payload>({
  definition,
  payload,
}: {
  definition: ScheduledAlertDefinition<Payload>;
  payload: Payload;
}) {
  const Notifications = await getNotificationsModule();
  if (!Notifications) {
    return null;
  }

  const permissionStatus = await ensureScheduledAlertPermissionsAsync(definition);
  if (permissionStatus !== 'granted') {
    return null;
  }

  const content = definition.buildContent(payload);
  const notificationId = await Notifications.scheduleNotificationAsync({
    content: {
      body: content.body,
      sound: definition.sound ?? false,
      title: content.title,
      interruptionLevel: definition.iosInterruptionLevel,
    },
    trigger: null,
  });
  activeNotificationIdsByChannel.set(definition.androidChannelId, notificationId);
  logScheduledAlert('shown-immediate', {
    channelId: definition.androidChannelId,
    notificationId,
  });

  return notificationId;
}

export async function clearBackgroundAlertAsync(notificationId: string | null) {
  const Notifications = await getNotificationsModule();
  if (!Notifications || !notificationId) {
    return;
  }

  const results = await Promise.allSettled([
    Notifications.cancelScheduledNotificationAsync(notificationId),
    Notifications.dismissNotificationAsync(notificationId),
  ]);
  const failure = results.find(result => result.status === 'rejected');
  if (failure?.status === 'rejected') throw failure.reason;
  logScheduledAlert('cleared', { notificationId });

  for (const [channelId, activeNotificationId] of activeNotificationIdsByChannel) {
    if (activeNotificationId === notificationId) {
      activeNotificationIdsByChannel.delete(channelId);
    }
  }
}

export async function clearBackgroundAlertDefinitionAsync<Payload>(
  definition: ScheduledAlertDefinition<Payload>,
) {
  const notificationId = activeNotificationIdsByChannel.get(definition.androidChannelId) ?? null;
  await clearBackgroundAlertAsync(notificationId);
}

function isNotificationPermissionGranted(permission: NotificationPermissionStatus) {
  if (Platform.OS !== 'ios') {
    return permission.granted;
  }

  return permission.granted || (permission.ios?.status ?? 0) >= 2;
}

/** A fresh, non-prompting status check, including iOS provisional/ephemeral access. */
export async function getAppNotificationPermissionStatusAsync(): Promise<ScheduledAlertPermissionStatus> {
  const Notifications = await getNotificationsModule();
  if (!Notifications) {
    return 'unavailable';
  }

  await configureNotificationHandlerOnce();
  return isNotificationPermissionGranted(await Notifications.getPermissionsAsync())
    ? 'granted' : 'permission_denied';
}
