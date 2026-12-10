import { tool } from '@langchain/core/tools';
import { z } from 'zod/v4';
import type { ActionsPort, TrainingDataPort } from '../core/ports';
import { safely } from './data';
import type { TurnRecord } from './presentation';

// Proposals Reed can make. Nothing here changes the person's data: the host checks a proposal,
// the turn records it, it is saved with the reply, and the person still taps to accept it.

export function planTools(data: TrainingDataPort, actions: ActionsPort, record: TurnRecord) {
  const options = tool(() => safely(() => data.planningOptions()), {
    name: 'planning_options',
    description: 'Exercises you may plan with (fit to their equipment and constraints) and their ready plans. Call before propose_plan.',
    schema: z.object({}),
  });

  const propose = tool(input => safely(async () => {
    const result = await actions.checkPlan(input);
    if (!result.ok) return `Not proposed: ${result.error}`;
    record.setProposal('plan', input, `A plan card: ${result.summary}. The person reviews it and taps Start.`);
    return `Proposed (${result.summary}). The plan card appears under your reply.`;
  }), {
    name: 'propose_plan',
    description: 'Create or revise a workout plan when they ask or accept your offer, with ids from planning_options. To revise, pass plannedSessionId, expectedRevision and the full exercise list.',
    schema: z.object({
      title: z.string().min(2).max(60),
      plannedSessionId: z.string().optional(),
      expectedRevision: z.number().int().optional(),
      exercises: z.array(z.object({
        exerciseCatalogId: z.string(),
        setCount: z.number().int().min(1).max(8),
        restSeconds: z.number().int().min(0).max(240),
        targetMetrics: z.array(z.record(z.string(), z.number())).optional().describe('Only when they asked to change targets; one object per set'),
      })).min(1).max(12),
      scheduledForAt: z.number().nullable().optional().describe('UTC ms, only if they asked for a day or time'),
    }),
  });

  return [options, propose];
}

export function workoutTools(data: TrainingDataPort, actions: ActionsPort, record: TurnRecord) {
  const options = tool(() => safely(() => data.workoutOptions()), {
    name: 'workout_options',
    description: 'The workout in progress: exercises, which ones can still be swapped, and the expected revision.',
    schema: z.object({}),
  });

  const swap = tool(input => safely(async () => {
    const swap = { operation: 'swap', ...input };
    const result = await actions.checkWorkoutSwap(swap);
    if (!result.ok) return `Not proposed: ${result.error}`;
    record.setProposal('workoutSwap', swap, `A swap card: ${result.summary}. The person taps Apply swap to accept.`);
    return `Proposed (${result.summary}). It is not applied until they tap Apply swap.`;
  }), {
    name: 'propose_workout_swap',
    description: 'Propose replacing one not-yet-logged exercise in the workout in progress, only when they ask to swap or change it. Ids from workout_options; the replacement from search_exercises.',
    schema: z.object({
      sessionId: z.string(),
      sessionExerciseId: z.string(),
      replacementCatalogId: z.string(),
      expectedRevision: z.number().int(),
      setCount: z.number().int().min(1).max(8),
      restSeconds: z.number().int().min(0).max(240),
      rationale: z.string().max(160),
    }),
  });

  return [options, swap];
}

export function backgroundTools(actions: ActionsPort, record: TurnRecord) {
  return [tool(input => safely(async () => {
    if (record.effects.jobs.length) return 'Not started: one background job per reply.';
    const result = await actions.checkJob();
    if (!result.ok) return `Not started: ${result.error}`;
    record.effects.jobs.push(input);
    return 'It starts as soon as your reply is sent, and you will post the result in the chat when it is done.';
  }), {
    name: 'start_background_job',
    description: 'Hand off long work and reply now: a deep look through months of history (analysis) or something you don\'t know well (research). Not when a data tool already covered their whole history. The result is posted to the chat within minutes; tell them you\'ll get back to them.',
    schema: z.object({
      kind: z.enum(['analysis', 'research']),
      title: z.string().max(80),
      brief: z.string().max(1500).describe('What to find out and why: the job does not see this conversation'),
    }),
  })];
}

export function bodyweightTool(record: TurnRecord) {
  return tool(({ kg, unit, on }) => {
    const valueKg = unit === 'lb' ? kg * 0.45359237 : kg;
    if (!(valueKg >= 25 && valueKg <= 350)) return 'Not recorded: that does not look like a bodyweight.';
    record.effects.bodyweight = { kg: Math.round(valueKg * 10) / 10, ...(on ? { on } : {}) };
    record.setWidget({ kind: 'weigh_in' }, `Their bodyweight, ${Math.round(valueKg * 10) / 10} kg, logged; the weigh-in card lets them correct it.`);
    return 'Will be logged with your reply.';
  }, {
    name: 'record_bodyweight',
    description: 'Log a bodyweight they gave you, typed or clearly readable on a photo, when number and unit are unambiguous.',
    schema: z.object({
      kg: z.number().describe('The number as shown'),
      unit: z.enum(['kg', 'lb']),
      on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('If not today'),
    }),
  });
}

const MAX_ACTIVITIES_PER_TURN = 5;
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/**
 * Something they did outside the workout logger and told you about: a wakeboarding afternoon,
 * a salsa night, a BJJ class. Saved as evidence with the reply, so it counts as an active day
 * and as load, and shown as a card they can correct.
 */
export function activityTool(record: TurnRecord) {
  return tool(input => {
    const activities = record.effects.activities ?? [];
    if (activities.length >= MAX_ACTIVITIES_PER_TURN) return `Not recorded: at most ${MAX_ACTIVITIES_PER_TURN} activities per reply.`;
    const duplicate = activities.findIndex(activity => activity.activityType === input.activityType && activity.observedDate === input.observedDate);
    const draft = {
      title: input.title.trim(),
      activityType: input.activityType.trim().toLowerCase(),
      observedDate: input.observedDate,
      ...(input.durationMinutes ? { durationMinutes: input.durationMinutes } : {}),
      perceivedLoad: input.perceivedLoad,
      bodyRegions: [...new Set(input.bodyRegions.map(region => region.trim().toLowerCase()).filter(Boolean))].slice(0, 8),
      summary: input.summary.trim(),
    };
    if (duplicate >= 0) activities[duplicate] = draft;
    else activities.push(draft);
    record.effects.activities = activities;
    record.setWidget({ kind: 'activity_evidence' }, `A card showing what you recorded: ${activities.map(activity => `${activity.title} on ${activity.observedDate}`).join('; ')}. They can correct or remove it.`);
    return 'Will be recorded with your reply. A card lets them correct it.';
  }, {
    name: 'record_activity',
    description: 'Record something they did outside the workout logger (wakeboarding, salsa, BJJ, a hike) so it counts as an active day and load. Only what they did, not plans.',
    schema: z.object({
      title: z.string().min(2).max(60).describe('In their words, e.g. "Salsa festival"'),
      activityType: z.string().min(2).max(40).describe('One lowercase word, e.g. "bjj"'),
      observedDate: isoDay,
      durationMinutes: z.number().int().min(1).max(1440).optional().describe('Only if said or clear'),
      perceivedLoad: z.enum(['light', 'moderate', 'hard']),
      bodyRegions: z.array(z.string().max(30)).max(8).describe('snake_case, e.g. ["upper_back"]'),
      summary: z.string().min(3).max(300).describe('One or two sentences'),
    }),
  });
}
