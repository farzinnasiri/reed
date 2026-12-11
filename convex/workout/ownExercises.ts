import { ConvexError, v, type Infer } from 'convex/values';
import { mutation, type MutationCtx } from '../_generated/server';
import type { Doc, Id } from '../_generated/dataModel';
import { resolveExerciseFocusAreas } from '../../domains/workout/exercise-focus';
import { resolveExerciseModifierCapabilities } from '../../domains/workout/modifier-capabilities';
import { cleanExerciseName, OWN_EXERCISE_NAME_MAX, ownExerciseKinds, ownExerciseMuscles, ownExerciseRow } from '../../domains/workout/own-exercises';
import { applyWorkoutChange, syncValidator } from './sync';

/**
 * Exercises a person made themselves. The phone names them (`exerciseId`), so one can be made and
 * logged without signal.
 */
const kindValidator = v.union(...ownExerciseKinds.map(({ value }) => v.literal(value)));
const muscleValidator = v.union(v.null(), ...ownExerciseMuscles.map(({ value }) => v.literal(value)));
const sync = v.optional(syncValidator);
const MAX_OWN_EXERCISES = 500;
const RENAMED_IN_HISTORY = 500;

/** Makes an exercise, or changes one: its name and muscle can change, how it is logged cannot. */
export const saveOwnExercise = mutation({
  args: { exerciseId: v.string(), kind: kindValidator, muscle: muscleValidator, name: v.string(), sync },
  handler: (ctx, { sync, ...exercise }) => applyWorkoutChange(ctx, sync, async profile => {
    const name = cleanExerciseName(exercise.name);
    if (!name || name.length > OWN_EXERCISE_NAME_MAX) throw new ConvexError(`Give the exercise a name of up to ${OWN_EXERCISE_NAME_MAX} characters.`);
    const existing = await findOwnExercise(ctx, profile._id, exercise.exerciseId);
    if (existing) {
      const kind = ownExerciseKinds.find(({ value }) => ownExerciseRow({ ...exercise, kind: value }).recipeKey === existing.recipeKey)?.value;
      if (kind !== exercise.kind) throw new ConvexError('How an exercise is logged cannot change.');
      await ctx.db.patch(existing._id, fullRow(exercise, profile._id));
      if (existing.name !== name) await renameInWorkouts(ctx, profile._id, existing._id, name);
      return existing._id;
    }
    const own = await ctx.db.query('exerciseCatalog').withIndex('by_owner_id', q => q.eq('ownerId', profile._id)).take(MAX_OWN_EXERCISES);
    if (own.length >= MAX_OWN_EXERCISES) throw new ConvexError('That is as many exercises as you can make.');
    return await ctx.db.insert('exerciseCatalog', fullRow(exercise, profile._id));
  }),
});

/** Takes it off the list. What was logged with it stays. */
export const deleteOwnExercise = mutation({
  args: { exerciseId: v.string(), sync },
  handler: (ctx, args) => applyWorkoutChange(ctx, args.sync, async profile => {
    const exercise = await findOwnExercise(ctx, profile._id, args.exerciseId);
    if (exercise) await ctx.db.patch(exercise._id, { isSupportedInLiveSession: false, updatedAt: Date.now() });
    return null;
  }),
});

export async function findOwnExercise(ctx: MutationCtx, profileId: Id<'profiles'>, exerciseId: string) {
  const exercise = await ctx.db.query('exerciseCatalog').withIndex('by_exercise_id', q => q.eq('exerciseId', exerciseId)).first();
  if (exercise && exercise.ownerId !== profileId) throw new ConvexError('That is not your exercise.');
  return exercise;
}

function fullRow(
  exercise: { exerciseId: string; kind: Infer<typeof kindValidator>; muscle: Infer<typeof muscleValidator>; name: string },
  ownerId: Id<'profiles'>,
): Omit<Doc<'exerciseCatalog'>, '_creationTime' | '_id'> {
  const row = ownExerciseRow(exercise);
  return { ...row, ...resolveExerciseFocusAreas(row), modifierCapabilities: resolveExerciseModifierCapabilities(row), ownerId, updatedAt: Date.now() };
}

/** Workouts keep the name an exercise had; a corrected one should read the same everywhere. */
async function renameInWorkouts(ctx: MutationCtx, profileId: Id<'profiles'>, exerciseCatalogId: Id<'exerciseCatalog'>, exerciseName: string) {
  const entries = await ctx.db
    .query('liveSessionExercises')
    .withIndex('by_profile_id_and_added_at', q => q.eq('profileId', profileId))
    .order('desc')
    .take(RENAMED_IN_HISTORY);
  for (const entry of entries) if (entry.exerciseCatalogId === exerciseCatalogId) await ctx.db.patch(entry._id, { exerciseName });
}
