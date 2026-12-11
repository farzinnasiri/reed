import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { useMutation } from 'convex/react';
import * as Notifications from 'expo-notifications';
import { AppState, Platform } from 'react-native';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { startNotificationReplies } from './notification-replies';
import { createPushDeviceLifecycle } from './push-device-lifecycle';
import { disablePushDeviceAsync, registerPushDeviceAsync } from './push-notifications';
import { subscribePermissionChanges } from './permission-runtime';

const Context = createContext<ReturnType<typeof createDeviceOwner> | null>(null);

function createDeviceOwner(
  disableDevice: Parameters<typeof registerPushDeviceAsync>[0]['disableDevice'],
  registerDevice: Parameters<typeof registerPushDeviceAsync>[0]['registerDevice'],
) {
  return createPushDeviceLifecycle({
    register: (requestPermission = false) => registerPushDeviceAsync({ disableDevice, registerDevice, requestPermission }),
    disable: (reason) => disablePushDeviceAsync(disableDevice, reason),
  });
}

export function PushDeviceProvider({
  profileId,
  children,
}: {
  profileId: Id<'profiles'> | null;
  children: ReactNode;
}) {
  const disableDevice = useMutation(api.notificationDevices.disableCurrentDevice);
  const registerDevice = useMutation(api.notificationDevices.registerDevice);
  const sendMessage = useMutation(api.reed.sendMessage);
  const owner = useMemo(() => {
    const next = createDeviceOwner(disableDevice, registerDevice);
    if (!profileId) next.dispose();
    return next;
  }, [disableDevice, registerDevice, profileId]);

  useEffect(() => {
    if (!profileId || (Platform.OS !== 'android' && Platform.OS !== 'ios')) return;
    owner.activate();
    void owner.register();
    // Expo emits a native FCM/APNs token here. Registration resolves an Expo token instead.
    const subscription = Notifications.addPushTokenListener(() => {
      void owner.register();
    });
    const foreground = AppState.addEventListener('change', state => {
      if (state === 'active') void owner.register();
    });
    const unsubscribe = subscribePermissionChanges(kind => {
      if (kind === 'notifications') void owner.register();
    });
    return () => {
      subscription.remove();
      foreground.remove();
      unsubscribe();
      owner.dispose();
    };
  }, [owner, profileId]);

  useEffect(() => {
    if (!profileId || (Platform.OS !== 'android' && Platform.OS !== 'ios')) return;
    return startNotificationReplies({ profileId, sendMessage });
  }, [profileId, sendMessage]);

  return <Context.Provider value={owner}>{children}</Context.Provider>;
}

export function usePushDevice() {
  const value = useContext(Context);
  if (!value) throw new Error('Push devices require the authenticated navigation provider.');
  return value;
}
