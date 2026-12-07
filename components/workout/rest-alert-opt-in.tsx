import { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';
import { ReedButton } from '@/components/ui/reed-button';
import { ReedText } from '@/components/ui/reed-text';
import { useReedTheme } from '@/design/provider';
import { getAppNotificationPermissionStatusAsync, requestAppNotificationPermissionsAsync, type ScheduledAlertPermissionStatus } from '@/lib/background-alerts';
import { usePermissionRevision } from '@/lib/use-permission-revision';

/** A feature opt-in, never an automatic preprompt when a timer starts. */
export function RestAlertOptIn() {
  const { theme } = useReedTheme();
  const revision = usePermissionRevision('notifications');
  const [status, setStatus] = useState<ScheduledAlertPermissionStatus | null>(null);
  const [working, setWorking] = useState(false);
  useEffect(() => {
    let current = true;
    void getAppNotificationPermissionStatusAsync().then(value => {
      if (current) setStatus(value);
    }).catch(() => { if (current) setStatus('unavailable'); });
    return () => { current = false; };
  }, [revision]);
  if (Platform.OS === 'web' || status !== 'permission_denied') return null;

  async function enable() {
    if (working) return;
    setWorking(true);
    try { setStatus(await requestAppNotificationPermissionsAsync('rest_timer')); }
    finally { setWorking(false); }
  }
  return <View style={{ gap: theme.spacing.xxs }}>
    <ReedText tone="secondary" variant="caption">Get an alert when rest ends with Reed in the background. Your timer works here without alerts.</ReedText>
    <ReedButton label="Enable rest alerts" variant="secondary" disabled={working} onPress={() => void enable()} />
  </View>;
}
