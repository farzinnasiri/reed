import { ConvexError, v } from 'convex/values';
import { mutation, type MutationCtx, type QueryCtx } from '../_generated/server';
import type { Doc, Id } from '../_generated/dataModel';
import { resolveExerciseFocusAreas } from '../../domains/workout/exercise-focus';
import { resolveExerciseModifierCapabilities } from '../../domains/workout/modifier-capabilities';
import { cleanExerciseName, loggedAs, ownExerciseProblem, ownExerciseRow, readOwnExercise, type OwnExercise } from '../../domains/workout/own-exercises';
import { findExercise, normalizeExerciseName } from '../reedTrainingContext';
import { applyWorkoutChange, syncValidator } from './sync';
import { ownExerciseValidator } from './validators';

// Exercises a person made themselves, or Reed made for them. The phone names them (`exerciseId`),
// so one can be made and logged without signal.


const sync = v.optional(syncValidator);
const MAX_OWN_EXERCISES = 500;
const RENAMED_IN_HISTORY = 500;

export const saveOwnExercise = mutation({
  args: { ...ownExerciseValidator.fields, sync },
  handler: (ctx, { sync, ...exercise }) => applyWorkoutChange(ctx, sync, profile => writeOwnExercise(ctx, profile._id, exercise)),
});

/** Makes an exercise, or changes one: anything but how it is logged can change. Reed makes them here too. */
export async function writeOwnExercise(ctx: MutationCtx, profileId: Id<'profiles'>, exercise: OwnExercise) {
  const problem = ownExerciseProblem(exercise);
  if (problem) throw new ConvexError(problem);
  const row = fullRow(exercise, profileId);
  const existing = await findOwnExercise(ctx, profileId, exercise.exerciseId);
  if (existing) {
    if (loggedAs(readOwnExercise(existing)) !== loggedAs(exercise)) throw new ConvexError('How an exercise is logged cannot change.');
    await ctx.db.patch(existing._id, row);
    if (existing.name !== row.name) await renameInWorkouts(ctx, profileId, existing._id, row.name);
    return existing._id;
  }
  const own = await ctx.db.query('exerciseCatalog').withIndex('by_owner_id', q => q.eq('ownerId', profileId)).take(MAX_OWN_EXERCISES);
  if (own.length >= MAX_OWN_EXERCISES) throw new ConvexError('That is as many exercises as you can make.');
  return await ctx.db.insert('exerciseCatalog', row);
}

/** Their exercise by this name, among everyone's and their own: a second one would split its history. */
export async function exerciseNamed(ctx: QueryCtx, profileId: Id<'profiles'>, name: string) {
  const wanted = normalizeExerciseName(name);
  const found = await findExercise(ctx, name, profileId);
  return found && normalizeExerciseName(found.name) === wanted ? found : null;
}

/** Takes it off the list. What was logged with it stays. */
export const deleteOwnExercise = mutation({
  args: { exerciseId: v.string(), sync },
  handler: (ctx, args) => applyWorkoutChange(ctx, args.sync, async profile => {
    const exercise = await findOwnExercise(ctx, profile._id, args.exerciseId);
    if (exercise) await ctx.db.patch(exercise._id, { isSupportedInLiveSession: false, updatedAt: Date.now() });
    return null;
  }),
});

export async function findOwnExercise(ctx: QueryCtx, profileId: Id<'profiles'>, exerciseId: string) {
  const exercise = await ctx.db.query('exerciseCatalog').withIndex('by_exercise_id', q => q.eq('exerciseId', exerciseId)).first();
  if (exercise && exercise.ownerId !== profileId) throw new ConvexError('That is not your exercise.');
  return exercise;
}

function fullRow(exercise: OwnExercise, ownerId: Id<'profiles'>): Omit<Doc<'exerciseCatalog'>, '_creationTime' | '_id'> {
  const row = ownExerciseRow({ ...exercise, name: cleanExerciseName(exercise.name) });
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
