import { tool } from '@langchain/core/tools';
import { z } from 'zod/v4';
import type { TrainingDataPort } from '../core/ports';
import { calculate } from './calculate';

// Read-only access to the person's training data. The model never writes queries; it picks
// a tool and a date range, and the port returns bounded, already-formatted JSON.

const MAX_TOOL_OUTPUT = 14_000;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('YYYY-MM-DD in the person\'s local calendar');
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
      description: 'Overview of a period: sessions, logged sets, main exercises, work focus and session notes. Start here for "how did my week/month go".',
      schema: z.object(range),
    }),
    tool(input => safely(() => data.listSessions({ range: { from: input.from, to: input.to }, limit: input.limit ?? 20, cursor: input.cursor })), {
      name: 'list_sessions',
      description: 'Ended workouts in a period, newest first: start time, duration, exercises, set counts and notes. Paged with cursor.',
      schema: z.object({ ...range, limit: z.number().int().min(1).max(50).optional(), cursor: z.string().nullable().optional() }),
    }),
    tool(input => safely(() => data.getSession(input.sessionId)), {
      name: 'get_session',
      description: 'One workout in full: every exercise and every logged set in order.',
      schema: z.object({ sessionId: z.string() }),
    }),
    tool(input => safely(() => data.listSets({ range: { from: input.from, to: input.to }, exercise: input.exercise, includeWarmups: input.includeWarmups ?? false, limit: input.limit ?? 100, cursor: input.cursor })), {
      name: 'list_sets',
      description: 'Raw logged sets, one row per set, oldest first, optionally for one exercise. A page can hold fewer rows than the limit; keep paging while nextCursor is not null. Use for your own analysis when the fixed analyses do not answer the question. Paged with cursor.',
      schema: z.object({
        ...range,
        exercise: z.string().optional().describe('Exercise name to filter by'),
        includeWarmups: z.boolean().optional(),
        limit: z.number().int().min(1).max(300).optional(),
        cursor: z.string().nullable().optional(),
      }),
    }),
    tool(input => safely(() => data.analyze({ metric: input.metric, range: { from: input.from, to: input.to }, exercise: input.exercise })), {
      name: 'analyze_training',
      description: [
        'Deterministic analyses computed in code over a period. Very long periods are read from the most recent data back; the result says when it stopped.',
        'weekly_load: sessions, sets, hard sets and minutes per week;',
        'session_times: when sessions start (hour of day, weekday) and how regular that is;',
        'intensity_by_set_order: within each exercise, how load and effort change from its first to its last sets (e.g. starting heavy then fading);',
        'exercise_frequency: how often each exercise appears;',
        'consistency: active days per week, gaps and streaks;',
        'personal_records: best performances and when they happened.',
      ].join(' '),
      schema: z.object({
        metric: z.enum(['weekly_load', 'session_times', 'intensity_by_set_order', 'exercise_frequency', 'consistency', 'personal_records']),
        ...range,
        exercise: z.string().optional().describe('Limit to one exercise where it makes sense'),
      }),
    }),
    tool(input => safely(() => data.exerciseHistory({ exercise: input.exercise, range: { from: input.from, to: input.to } })), {
      name: 'exercise_history',
      description: 'How one exercise has gone over a period: exposures, best set, heaviest load, recent sets.',
      schema: z.object({ exercise: z.string(), ...range }),
    }),
    tool(input => safely(() => data.bodyweight(input)), {
      name: 'bodyweight_trend',
      description: 'Bodyweight entries and change over a period.',
      schema: z.object(range),
    }),
    tool(input => safely(() => data.goals(input.status ?? 'active')), {
      name: 'training_goals',
      description: 'What the person is working toward, counted from their logs: the number each journey tracks and commitments that count themselves, with progress.',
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
      description: 'Exact arithmetic. Supports + - * / ^ %, parentheses and sum, avg, median, min, max, stdev, round(x, digits), pct(part, total), e1rm(load, reps). Use it for any number you will state.',
      schema: z.object({ expression: z.string() }),
    }),
  ];
}
