import type { Id } from './_generated/dataModel';

export type ReedTimeRange =
  | { preset: 'today' }
  | { preset: 'yesterday' }
  | { preset: 'this_week' }
  | { preset: 'last_week' }
  | { preset: 'last_n_days'; days: number }
  | { preset: 'last_n_weeks'; weeks: number }
  /** Inclusive local calendar dates, YYYY-MM-DD. Used by the engine's data tools. */
  | { preset: 'between'; from: string; to: string };

export type ReedContextBlock = {
  content: string;
  title: string;
};

export type ReedContextScope = {
  clientNow: number;
  clientTimeZone?: string;
  profileId: Id<'profiles'>;
};
