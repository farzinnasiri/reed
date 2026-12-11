import AsyncStorage from '@react-native-async-storage/async-storage';
import { useConvex, useConvexAuth, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import type { FunctionReference } from 'convex/server';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { api } from '@/convex/_generated/api';
import { viewLiveWorkout, type LiveWorkout, type LiveWorkoutView } from '@/domains/workout/live-workout';
import type { WorkoutOp } from '@/domains/workout/live-workout-ops';
import { useWorkoutLiveActivity } from '@/lib/live-activity/use-workout-live-activity';
import { newLocalId, WorkoutOutbox, type OutboxState, type OwnExerciseOp } from './workout-outbox';
import { ExerciseCatalogProvider } from './exercise-catalog';
import { WorkoutRestEffects } from './workout-rest-effects';

type WorkoutRuntime = {
  clearLost: () => void;
  /** Changes the workout: on screen now, on the backend when there is a connection. */
  dispatch: (op: WorkoutOp) => LiveWorkout | null;
  finishing: boolean;
  /** A change the backend would not take. */
  lost: string | null;
  oldestUnsyncedAt: number | null;
  ownExerciseOps: OwnExerciseOp[];
  restPermissionDenied: boolean;
  /** Null when no workout is running; undefined while that is still unknown. */
  session: LiveWorkoutView | null | undefined;
};

const Context = createContext<WorkoutRuntime | null>(null);

// Losing one of these changes nothing that was logged: the rest was over anyway, or the exercise was opened elsewhere.
const HARMLESS = new Set<WorkoutOp['name']>(['endRest', 'selectExercise', 'updateRestProcess', 'pauseLiveCardio', 'resumeLiveCardio']);

/** Lives above navigation so freezing or leaving Workout does not cancel a running rest. */
export function WorkoutSessionRuntimeProvider({ children, profileId }: { children: ReactNode; profileId: string }) {
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const [lost, setLost] = useState<string | null>(null);
  const clearLost = useCallback(() => setLost(null), []);
  const [outbox] = useState(() => new WorkoutOutbox({
    deviceId: newLocalId(),
    isRefused: error => error instanceof ConvexError && !/^(Not authenticated|Viewer profile is missing)/.test(String(error.data)),
    onLost: op => { if (!HARMLESS.has(op.name)) setLost('One change could not be saved. Check the workout.'); },
    send: ({ op, sync }) => convex.mutation(
      api.liveSessions[op.name] as unknown as FunctionReference<'mutation', 'public', Record<string, unknown>>,
      { ...op.args, sync },
    ),
    storage: {
      read: () => AsyncStorage.getItem(storageKey(profileId)),
      write: value => AsyncStorage.setItem(storageKey(profileId), value),
    },
  }));
  const server = useQuery(api.liveSessions.getCurrent, {});
  const state: OutboxState = useSyncExternalStore(outbox.subscribe, outbox.getState, outbox.getState);

  useEffect(() => { void outbox.load(); }, [outbox]);
  useEffect(() => { if (server) outbox.receive(server); }, [outbox, server]);
  useEffect(() => {
    outbox.setOpen(isAuthenticated);
    return () => outbox.setOpen(false);
  }, [isAuthenticated, outbox]);

  const { finishing, oldestAt, ownExerciseOps, workout } = state;
  const session = useMemo(() => workout && viewLiveWorkout(workout), [workout]);
  const [restPermissionDenied, setRestPermissionDenied] = useState(false);
  const onPermissionDenied = useCallback(() => setRestPermissionDenied(true), []);
  const onPermissionGranted = useCallback(() => setRestPermissionDenied(false), []);
  useWorkoutLiveActivity(session);
  const runtime = useMemo<WorkoutRuntime>(
    () => ({ clearLost, dispatch: op => outbox.dispatch(op), finishing, lost, oldestUnsyncedAt: oldestAt, ownExerciseOps, restPermissionDenied, session }),
    [clearLost, finishing, lost, oldestAt, outbox, ownExerciseOps, restPermissionDenied, session],
  );
  return (
    <Context.Provider value={runtime}>
      <WorkoutRestEffects restCard={session?.restRuntime ?? null} onPermissionDenied={onPermissionDenied} onPermissionGranted={onPermissionGranted} />
      <ExerciseCatalogProvider ownExerciseOps={ownExerciseOps} profileId={profileId}>{children}</ExerciseCatalogProvider>
    </Context.Provider>
  );
}

function storageKey(profileId: string) {
  return `reed.workout.v1.${profileId}`;
}

export function useWorkoutSessionRuntime() {
  const value = useContext(Context);
  if (!value) throw new Error('Workout runtime requires the authenticated app shell.');
  return value;
}
