import { useCallback, useState } from 'react';
import { getRestSnapshot, type RestProcessLike } from '@/domains/workout/rest';
import { useRunningTicker } from './use-running-ticker';

/** The clock is local; timer state always comes from the authoritative session. */
export function useRestCountdown(timer: RestProcessLike | null) {
  const [now, setNow] = useState(Date.now);
  const tick = useCallback(() => setNow(Date.now()), []);
  const snapshot = timer ? getRestSnapshot(timer, Math.max(now, timer.startedAt ?? 0)) : null;
  useRunningTicker({ anchor: timer?.startedAt, isRunning: snapshot?.isRunning ?? false, onTick: tick });
  return snapshot;
}
