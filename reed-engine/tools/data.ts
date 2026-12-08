import { tool } from '@langchain/core/tools';
import { z } from 'zod/v4';
import type { TrainingDataPort } from '../core/ports';
import { calculate } from './calculate';

// Read-only access to the person's training data. The model never writes queries; it picks
// a tool and a date range, and the port returns bounded, already-formatted JSON.

// Every round of a turn resends what earlier tools returned, so a large output is paid for again
// and again. Pages and narrower ranges are cheaper than one huge answer.
const MAX_TOOL_OUTPUT = 10_000;
// The thinker's instructions say once that dates are YYYY-MM-DD in their local calendar.
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const range = { from: isoDate, to: isoDate };

function toolOutput(value: unknown) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  if (text.length <= MAX_TOOL_OUTPUT) return text;
  // The cursor sits at the end of a page; keep it so the next page is still reachable.
  const cursor = value && typeof value === 'object' && 'nextCursor' in value ? (value as { nextCursor: unknown }).nextCursor : undefined;
  const next = typeof cursor === 'string' ? ` Rows after this point were cut; to continue past this page use cursor "${cursor}", or ask for a smaller limit.` : ' Narrow the date range or ask for a smaller limit.';
  return `${text.slice(0, MAX_TOOL_OUTPUT)}\n[truncated.${next}]`;
}

/** Tool errors go back to the model as text so it can correct itself instead of failing the turn. */
export async function safely(run: () => Promise<unknown>) {
  try {
    return toolOutput(await run());
  } catch (error) {
    return `Error: ${error instanceof Error ? error.message : 'the tool failed'}`;
  }
}

export function dataTools(data: TrainingDataPort) {
  return [
    tool(input => safely(() => data.summarize(input)), {
      name: 'training_summary',
      description: 'Overview of a period: sessions, sets, main exercises, focus and session notes. Start here for "how did my week go".',
      schema: z.object(range),
    }),
    tool(input => safely(() => data.listSessions({ range: { from: input.from, to: input.to }, limit: input.limit ?? 20, cursor: input.cursor })), {
      name: 'list_sessions',
      description: 'Ended workouts in a period, newest first: time, duration, exercises, set counts, notes. Paged.',
      schema: z.object({ ...range, limit: z.number().int().min(1).max(50).optional(), cursor: z.string().nullable().optional() }),
    }),
    tool(input => safely(() => data.getSession(input.sessionId)), {
      name: 'get_session',
      description: 'One workout in full: every exercise and every logged set in order.',
      schema: z.object({ sessionId: z.string() }),
    }),
    tool(input => safely(() => data.listSets({ range: { from: input.from, to: input.to }, exercise: input.exercise, includeWarmups: input.includeWarmups ?? false, limit: input.limit ?? 100, cursor: input.cursor })), {
      name: 'list_sets',
      description: 'Raw logged sets, oldest first, optionally for one exercise, for your own analysis when analyze_training does not answer it. Keep paging while nextCursor is not null.',
      schema: z.object({
        ...range,
        exercise: z.string().optional(),
        includeWarmups: z.boolean().optional(),
        limit: z.number().int().min(1).max(300).optional(),
        cursor: z.string().nullable().optional(),
      }),
    }),
    tool(input => safely(() => data.analyze({ metric: input.metric, range: { from: input.from, to: input.to }, exercise: input.exercise })), {
      name: 'analyze_training',
      description: [
        'Analyses computed in code over a period (long periods are read newest first; the result says where it stopped).',
        'weekly_load: sessions, sets, hard sets, minutes per week. session_times: when sessions start and how regular.',
        'intensity_by_set_order: how load and effort change from first to last sets of each exercise.',
        'exercise_frequency. consistency: active days per week, gaps, streaks. personal_records: bests and when.',
      ].join(' '),
      schema: z.object({
        metric: z.enum(['weekly_load', 'session_times', 'intensity_by_set_order', 'exercise_frequency', 'consistency', 'personal_records']),
        ...range,
        exercise: z.string().optional(),
      }),
    }),
    tool(input => safely(() => data.exerciseHistory({ exercise: input.exercise, range: { from: input.from, to: input.to } })), {
      name: 'exercise_history',
      description: 'One exercise over a period: exposures, best set, heaviest load, recent sets.',
      schema: z.object({ exercise: z.string(), ...range }),
    }),
    tool(input => safely(() => data.bodyweight(input)), {
      name: 'bodyweight_trend',
      description: 'Bodyweight entries and change over a period.',
      schema: z.object(range),
    }),
    tool(input => safely(() => data.goals(input.status ?? 'active')), {
      name: 'training_goals',
      description: 'What they are working toward, counted from their logs: journey numbers and self-counting commitments, with progress.',
      schema: z.object({ status: z.enum(['all', 'active', 'completed', 'missed', 'archived']).optional() }),
    }),
    tool(input => safely(() => data.searchExercises(input.query, input.limit ?? 8)), {
      name: 'search_exercises',
      description: 'Find exercises in Reed\'s catalog by name or muscle.',
      schema: z.object({ query: z.string(), limit: z.number().int().min(1).max(20).optional() }),
    }),
    tool(async ({ expression }) => {
      try {
        return String(calculate(expression));
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'could not calculate'}`;
      }
    }, {
      name: 'calculate',
      description: 'Exact arithmetic for any number you will state: + - * / ^ %, parentheses, sum, avg, median, min, max, stdev, round(x, digits), pct(part, total), e1rm(load, reps).',
      schema: z.object({ expression: z.string() }),
    }),
  ];
}
