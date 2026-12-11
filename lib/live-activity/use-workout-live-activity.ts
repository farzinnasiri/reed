import { useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';
import { useReedTheme } from '@/design/provider';
import { syncWorkoutActivity, workoutActivityFaces } from './sync';
import type { LiveWorkoutView } from '@/domains/workout/live-workout';
import { workoutActivityProps } from './workout-activity';

/**
 * Keeps the workout Live Activity in step with the live session. Mounted once, beside the rest alerts
 * in WorkoutSessionRuntimeProvider, so it outlives the workout screen.
 */
export function useWorkoutLiveActivity(session: LiveWorkoutView | null | undefined) {
  const { theme } = useReedTheme();
  const accent = String(theme.colors.accent);
  const accentInk = String(theme.colors.accentInk);
  const [faces, setFaces] = useState<string | null>(null);
  // ActivityKit only starts an activity while Reed is in the foreground; coming back retries.
  const [foregrounds, setForegrounds] = useState(0);

  useEffect(() => {
    void workoutActivityFaces().then(setFaces);
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') setForegrounds(count => count + 1);
    });
    return () => subscription.remove();
  }, []);

  const props = useMemo(
    () => (session === undefined ? undefined : workoutActivityProps(session, { accent, accentInk, faces })),
    [session, accent, accentInk, faces],
  );
  const key = props === undefined ? undefined : JSON.stringify(props);

  useEffect(() => {
    // Still loading: leave whatever activity exists alone rather than ending it on launch.
    if (key === undefined) return;
    void syncWorkoutActivity(key === 'null' ? null : JSON.parse(key));
  }, [key, foregrounds]);

  // Signing out unmounts the app shell: no workout should stay on the Lock Screen after that.
  useEffect(() => () => { void syncWorkoutActivity(null); }, []);
}
