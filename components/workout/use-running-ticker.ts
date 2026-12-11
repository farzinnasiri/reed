import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

/**
 * Ticks on the whole seconds of a running clock that started at `anchor` (or when it began to run),
 * and at once when the app comes back. A plain interval drifts off those seconds, so a clock would
 * now and then skip one or show one twice.
 */
export function useRunningTicker({ anchor, isRunning, onTick }: {
  anchor?: number | null;
  isRunning: boolean;
  onTick: () => void;
}) {
  const onTickRef = useRef(onTick);
  useEffect(() => { onTickRef.current = onTick; }, [onTick]);

  useEffect(() => {
    if (!isRunning) return;
    const start = anchor ?? Date.now();
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      const intoSecond = (((Date.now() - start) % 1000) + 1000) % 1000;
      timer = setTimeout(tick, 1000 - intoSecond);
    };
    const tick = () => {
      clearTimeout(timer);
      onTickRef.current();
      schedule();
    };
    schedule();
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') tick(); });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [anchor, isRunning]);
}
