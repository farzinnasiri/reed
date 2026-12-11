import Ionicons from '@expo/vector-icons/Ionicons';
import { useConvexConnectionState } from 'convex/react';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useReedTheme } from '@/design/provider';
import { useWorkoutSessionRuntime } from './workout-session-runtime';

// An ordinary save, or the moment after unlocking the phone, is not worth mentioning.
const LATE_MS = 4_000;

/** Whether changes have been only on this phone for a while, or there has been no connection to save them with. */
export function useIsUnsynced() {
  const { oldestUnsyncedAt } = useWorkoutSessionRuntime();
  const { isWebSocketConnected } = useConvexConnectionState();
  const waiting = oldestUnsyncedAt !== null || !isWebSocketConnected;
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setLate(true), LATE_MS);
    return () => { clearTimeout(timer); setLate(false); };
  }, [waiting]);
  return late;
}

/** A small cloud while that lasts. */
export function UnsyncedMark() {
  const { theme } = useReedTheme();
  const { oldestUnsyncedAt } = useWorkoutSessionRuntime();
  const isUnsynced = useIsUnsynced();
  if (!isUnsynced) return null;
  return (
    <View
      accessibilityLabel={oldestUnsyncedAt === null ? 'No connection' : 'Not synced yet. Saved on this phone.'}
      accessibilityLiveRegion="polite"
      accessible
    >
      <Ionicons color={String(theme.colors.inkMuted)} name="cloud-offline-outline" size={16} />
    </View>
  );
}
