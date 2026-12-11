import { z } from 'zod/v4';

// What Reed's proposal tools take, and what Convex checks and saves: one definition for both.

/** One exercise as Reed prescribes it, in a plan or a workout in progress. */
export const prescriptionSchema = z.object({
  exerciseId: z.string().describe('From planning_options, search_exercises or make_exercise'),
  sets: z.number().int().min(1).max(10),
  restSeconds: z.number().int().min(0).max(600),
  targets: z.array(z.record(z.string(), z.number())).min(1).max(10).optional()
    .describe('What to aim for, in what the exercise `logs`, e.g. [{"laps":5}]: one for every set, or one per set. Anything left out stays as they last did it'),
  note: z.string().trim().max(160).optional().describe('A cue for this exercise that day, e.g. "easy, switch feet each lap"'),
});

export const planSchema = z.object({
  title: z.string().trim().min(2).max(60),
  plannedSessionId: z.string().optional(),
  expectedRevision: z.number().int().optional(),
  exercises: z.array(prescriptionSchema).min(1).max(12),
  scheduledForAt: z.number().min(0).max(8.64e15).nullable().optional().describe('UTC ms, only if they asked for a day or time'),
});

export const workoutChangeSchema = z.object({
  operation: z.enum(['add', 'swap']),
  sessionExerciseId: z.string().optional().describe('swap: the exercise to replace, from workout_options'),
  ...prescriptionSchema.shape,
  rationale: z.string().trim().min(1).max(160),
});

export type Prescription = z.infer<typeof prescriptionSchema>;
