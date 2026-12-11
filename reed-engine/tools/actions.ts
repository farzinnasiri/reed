import { tool } from '@langchain/core/tools';
import { z } from 'zod/v4';
import { cleanExerciseName, OWN_EXERCISE_HOW_MAX, OWN_EXERCISE_NAME_MAX, ownExerciseKinds, ownExerciseMuscles, type OwnExercise, type OwnExerciseKind, type OwnExerciseMuscle } from '../../domains/workout/own-exercises';
import type { ActionsPort, TrainingDataPort } from '../core/ports';
import { planSchema, workoutChangeSchema } from '../proposals';
import { safely } from './data';
import type { TurnRecord } from './presentation';

// Proposals Reed can make. Nothing here changes the person's data: the host checks a proposal,
// the turn records it, it is saved with the reply, and the person still taps to accept it.

export function planTools(data: TrainingDataPort, actions: ActionsPort, record: TurnRecord) {
  const options = tool(() => safely(() => data.planningOptions()), {
    name: 'planning_options',
    description: 'Their ready plans, and the exercises they do or made. Call before propose_plan; find any other exercise with search_exercises.',
    schema: z.object({}),
  });

  const propose = tool(input => safely(async () => {
    const result = await actions.checkPlan(input, record.effects.exercises ?? []);
    if (!result.ok) return `Not proposed: ${result.error}`;
    record.setProposal('plan', input, `A plan card: ${result.summary}. The person reviews it and taps Start.`);
    return `Proposed (${result.summary}). The plan card appears under your reply.`;
  }), {
    name: 'propose_plan',
    description: 'Create or revise a workout plan when they ask or accept your offer; a single exercise is a plan too. To revise, pass plannedSessionId, expectedRevision and the full exercise list. Allow for anything marked `caution`.',
    schema: planSchema,
  });

  return [options, propose, makeExerciseTool(actions, record)];
}

export function workoutTools(data: TrainingDataPort, actions: ActionsPort, record: TurnRecord) {
  const options = tool(() => safely(() => data.workoutOptions()), {
    name: 'workout_options',
    description: 'The workout in progress: its exercises, which one is open, and which can\'t be swapped.',
    schema: z.object({}),
  });

  const change = tool(input => safely(async () => {
    const result = await actions.checkWorkoutChange(input, record.effects.exercises ?? []);
    if (!result.ok) return `Not proposed: ${result.error}`;
    const button = input.operation === 'add' ? 'Add it' : 'Apply swap';
    record.setProposal('workoutChange', input, `A card: ${result.summary}. The person taps ${button} to accept.`);
    return `Proposed (${result.summary}). Nothing changes until they tap ${button}.`;
  }), {
    name: 'propose_workout_change',
    description: 'Propose adding an exercise to the workout in progress, or swapping one they haven\'t logged yet, when they ask. One change per reply.',
    schema: workoutChangeSchema,
  });

  return [options, change, makeExerciseTool(actions, record)];
}

const MAX_EXERCISES_PER_TURN = 8;

/**
 * An exercise nothing in the catalog is: five laps of the cable park, the drill their physio
 * showed them. Usable at once, by the id it returns, in the plan or workout change of this turn.
 */
function makeExerciseTool(actions: ActionsPort, record: TurnRecord) {
  return tool(input => safely(async () => {
    const made = record.effects.exercises ?? [];
    const again = made.find(({ name }) => name.toLowerCase() === cleanExerciseName(input.name).toLowerCase());
    const exercise: OwnExercise = {
      exerciseId: input.exerciseId ?? again?.exerciseId ?? `own-reed-${globalThis.crypto.randomUUID().slice(0, 8)}`,
      kind: input.kind,
      muscle: input.muscle ?? null,
      name: cleanExerciseName(input.name),
      ...(input.how ? { how: input.how } : {}),
      ...(input.unit ? { unit: input.unit } : {}),
    };
    if (made.length >= MAX_EXERCISES_PER_TURN && !made.some(({ exerciseId }) => exerciseId === exercise.exerciseId)) return `Not made: at most ${MAX_EXERCISES_PER_TURN} exercises per reply.`;
    const result = await actions.checkExercise(exercise);
    if (!result.ok) return `Not made: ${result.error}`;
    record.addExercise(exercise, `An exercise you made for them: ${result.summary}. It is in their exercise list from now on.`);
    return `Made: ${result.summary}. Its id is ${exercise.exerciseId}. It goes in their exercise list with your reply; no card shows it, so if they want to do it, put it in a plan or their workout now.`;
  }), {
    name: 'make_exercise',
    description: [
      'Make an exercise that search_exercises doesn\'t have, when they ask for one or their plan needs it: a drill, something from their sport (laps of the cable park), what their physio gave them.',
      'kind is what a set of it records. count: anything counted that isn\'t reps, with its unit (5 "laps", 10 "clean landings"); countTime: that and how long it took; weightTime: carries and loaded holds; time, distance: cardio.',
      'Only for something they will do again and want logged; what they already did once goes in record_activity.',
    ].join(' '),
    schema: z.object({
      name: z.string().min(2).max(OWN_EXERCISE_NAME_MAX).describe('Short, as they would say it, without sets or numbers'),
      kind: z.enum(ownExerciseKinds.map(({ value }) => value) as [OwnExerciseKind, ...OwnExerciseKind[]]),
      unit: z.string().max(20).optional().describe('count and countTime: what is counted, plural, e.g. "laps"'),
      muscle: z.enum(ownExerciseMuscles.map(({ value }) => value) as [OwnExerciseMuscle, ...OwnExerciseMuscle[]]).nullable().optional().describe('The main muscle, if it has one'),
      how: z.string().max(OWN_EXERCISE_HOW_MAX).optional().describe('How to do it, in one to three sentences they read mid-workout. Never invent what a physio told them'),
      exerciseId: z.string().optional().describe('Only to change one marked theirOwn'),
    }),
  });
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
