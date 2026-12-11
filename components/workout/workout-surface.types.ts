import type { FunctionReturnType } from 'convex/server';
import type { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import type { LiveWorkoutView } from '@/domains/workout/live-workout';
import type {
  RangeOfMotion,
  SetOutcomeDetails,
} from '@/domains/workout/modifier-aware-calculations';

export type CatalogItem = FunctionReturnType<typeof api.exerciseCatalog.listForPicker>[number];

export type FilterOption = {
  label: string;
  parentFocusAreas?: string[];
  value: string;
};

export type MetricValues = Record<string, number>;

export type {  RangeOfMotion, SetOutcomeDetails };

export type WorkoutPage = 'timeline' | 'exercise';

type CurrentSession = LiveWorkoutView;
type SessionInsights = NonNullable<FunctionReturnType<typeof api.liveSessionInsights.getForActiveSession>>;

export type TimelineSet = CurrentSession['timeline'][number]['sets'][number];

export type TimelineRow = CurrentSession['timeline'][number];

export type EditingSet = {
  metrics: MetricValues;
  sessionExerciseId: Id<'liveSessionExercises'>;
  setLogId: Id<'activityLogs'>;
  setNumber: number;
  setOutcomeDetails: SetOutcomeDetails | null;
  warmup: boolean;
};

export type CaptureCard = NonNullable<CurrentSession['activeCard']['capture']>;

export type RestCard = NonNullable<CurrentSession['restRuntime']>;

export type LiveCardioCard = NonNullable<CurrentSession['activeCard']['liveCardio']>;

export type LiveCardioFinishSummary = {
  imageUrl?: string | null;
  elapsedSeconds: number;
  exerciseName: string;
  nextExerciseId: Id<'liveSessionExercises'> | null;
  summary: string;
};

export type LiveSessionSummary = SessionInsights['summary'];

export type LiveSessionFullInsights = SessionInsights['fullInsights'];
