import type { WorkoutActivityProps } from './workout-activity';

// Live Activities are iOS only; web has nothing to reconcile. See sync.native.ts.
export const isWorkoutActivitySupported = () => false;
export const workoutActivityFaces = async (): Promise<string | null> => null;
export const syncWorkoutActivity = async (_props: WorkoutActivityProps | null) => {};
export const endWorkoutActivity = async (_finish: { minutes: number; record?: boolean }) => {};
