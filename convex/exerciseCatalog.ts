import { ConvexError, v, type Infer } from 'convex/values';
import { internalMutation, mutation, query } from './_generated/server';
import type { MutationCtx } from './_generated/server';
import { requireViewerProfile } from './profiles';
import { resolveBodyweightLoadFactor } from '../domains/workout/bodyweight-load-factors';
import {
  exerciseFocusAreas,
  exerciseTargetAreas,
  normalizeExerciseFocusAreas,
  normalizeExerciseTargetAreas,
  resolveExerciseFocusAreas,
} from '../domains/workout/exercise-focus';
import {
  normalizeExerciseModifierCapabilities,
  resolveExerciseModifierCapabilities,
} from '../domains/workout/modifier-capabilities';
import { pickerExercise, resolveStoredFocusAreas } from '../domains/workout/picker-exercise';
import { recipeKeyOrNullValidator } from './workoutValidators';

const importRowValidator = v.object({
  aliases: v.array(v.string()),
  bodyPosition: v.optional(v.string()),
  canonicalFamily: v.string(),
  contextTags: v.array(v.string()),
  discoveryTags: v.array(v.string()),
  defaultSummaryFormat: v.optional(v.string()),
  equipment: v.array(v.string()),
  exerciseClass: v.string(),
  exerciseId: v.string(),
  forceType: v.optional(v.string()),
  isCardio: v.boolean(),
  isHold: v.boolean(),
  isSupportedInLiveSession: v.boolean(),
  jointsEmphasized: v.array(v.string()),
  laterality: v.optional(v.string()),
  loadType: v.optional(v.string()),
  mainMuscleGroups: v.array(v.string()),
  movementPatterns: v.array(v.string()),
  name: v.string(),
  notes: v.optional(v.string()),
  primaryModality: v.optional(v.string()),
  rawMetricRecipe: v.string(),
  recipeKey: v.optional(recipeKeyOrNullValidator),
  searchText: v.string(),
  secondaryMuscleGroups: v.array(v.string()),
  primaryFocusAreas: v.optional(v.array(v.string())),
  secondaryFocusAreas: v.optional(v.array(v.string())),
  primaryTargetAreas: v.optional(v.array(v.string())),
  secondaryTargetAreas: v.optional(v.array(v.string())),
  skillTags: v.array(v.string()),
  supportsLiveTracking: v.boolean(),
  usesBodyweight: v.boolean(),
});

const RECENT_EXERCISES = 8;

/** Every exercise anyone can log. The phone keeps a copy, so picking one works without signal. */
export const listForPicker = query({
  args: {},
  handler: async ctx => {
    await requireViewerProfile(ctx);
    const rows = await ctx.db
      .query('exerciseCatalog')
      .withIndex('by_supported_in_live_session_and_name', q => q.eq('isSupportedInLiveSession', true))
      .take(3000);
    const exercises = await Promise.all(rows.filter(row => row.ownerId === undefined).map(async row => {
      const exercise = pickerExercise(row, row.imageStorageId ? await ctx.storage.getUrl(row.imageStorageId) : null);
      return exercise && { ...exercise, _id: row._id };
    }));
    return exercises.filter(exercise => exercise !== null);
  },
});

/** What is this person's own in the picker: exercises they made, starred and used lately. */
export const getPickerState = query({
  args: {},
  handler: async ctx => {
    const profile = await requireViewerProfile(ctx);
    const [own, favorites, used] = await Promise.all([
      ctx.db.query('exerciseCatalog').withIndex('by_owner_id', q => q.eq('ownerId', profile._id)).take(500),
      ctx.db.query('exerciseFavorites').withIndex('by_profile_id', q => q.eq('profileId', profile._id)).take(1000),
      ctx.db.query('liveSessionExercises').withIndex('by_profile_id_and_added_at', q => q.eq('profileId', profile._id)).order('desc').take(100),
    ]);
    return {
      favoriteIds: favorites.map(favorite => favorite.exerciseCatalogId),
      own: own.filter(row => row.isSupportedInLiveSession).flatMap(row => {
        const exercise = pickerExercise(row, null);
        return exercise ? [{ ...exercise, _id: row._id }] : [];
      }),
      recentIds: [...new Set(used.map(entry => entry.exerciseCatalogId))].slice(0, RECENT_EXERCISES),
    };
  },
});

export const backfillModifierCapabilities = internalMutation({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const limit = Math.max(1, Math.min(args.limit ?? 300, 1000));
    const exercises = await ctx.db.query('exerciseCatalog').take(limit);
    let updated = 0;

    for (const exercise of exercises) {
      const modifierCapabilities = resolveExerciseModifierCapabilities({
        canonicalFamily: exercise.canonicalFamily,
        equipment: exercise.equipment,
        exerciseId: exercise.exerciseId,
        name: exercise.name,
        recipeKey: exercise.recipeKey,
      });

      const current = normalizeExerciseModifierCapabilities(exercise.modifierCapabilities);
      if (JSON.stringify(current) === JSON.stringify(modifierCapabilities)) {
        continue;
      }

      await ctx.db.patch(exercise._id, { modifierCapabilities });
      updated += 1;
    }

    return { scanned: exercises.length, updated };
  },
});

export const toggleFavorite = mutation({
  args: { exerciseCatalogId: v.id('exerciseCatalog') },
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const exercise = await ctx.db.get(args.exerciseCatalogId);

    if (!exercise || (exercise.ownerId && exercise.ownerId !== profile._id)) {
      throw new ConvexError('Exercise not found.');
    }

    const existing = await ctx.db
      .query('exerciseFavorites')
      .withIndex('by_profile_id_and_exercise_catalog_id', q =>
        q.eq('profileId', profile._id).eq('exerciseCatalogId', args.exerciseCatalogId),
      )
      .unique();

    if (existing) {
      await ctx.db.delete(existing._id);
      return { isFavorite: false };
    }

    await ctx.db.insert('exerciseFavorites', {
      exerciseCatalogId: args.exerciseCatalogId,
      profileId: profile._id,
    });

    return { isFavorite: true };
  },
});

export const importCatalogBatch = internalMutation({
  args: {
    rows: v.array(importRowValidator),
  },
  handler: async (ctx, args) => {
    let created = 0;
    for (const row of args.rows) {
      if (await upsertCatalogRow(ctx, row) === 'created') created += 1;
    }
    return { created, updated: args.rows.length - created };
  },
});

export async function upsertCatalogRow(ctx: MutationCtx, row: Infer<typeof importRowValidator>) {
  const existing = await ctx.db
    .query('exerciseCatalog')
    .withIndex('by_exercise_id', q => q.eq('exerciseId', row.exerciseId))
    .unique();
  const resolvedRecipeKey = row.recipeKey ?? null;
  const resolvedBodyweightLoadFactor = resolveBodyweightLoadFactor({
    canonicalFamily: row.canonicalFamily,
    exerciseId: row.exerciseId,
    isHold: row.isHold,
    recipeKey: resolvedRecipeKey,
    usesBodyweight: row.usesBodyweight,
  });
  const modifierCapabilities = resolveExerciseModifierCapabilities({
    canonicalFamily: row.canonicalFamily,
    equipment: row.equipment,
    exerciseId: row.exerciseId,
    name: row.name,
    recipeKey: resolvedRecipeKey,
  });
  const focusAreas = resolveRowFocusAreas(row);
  const patch = {
    ...row,
    primaryFocusAreas: focusAreas.primaryFocusAreas,
    primaryTargetAreas: focusAreas.primaryTargetAreas,
    secondaryFocusAreas: focusAreas.secondaryFocusAreas,
    secondaryTargetAreas: focusAreas.secondaryTargetAreas,
    ...(resolvedBodyweightLoadFactor === null ? {} : { bodyweightLoadFactor: resolvedBodyweightLoadFactor }),
    modifierCapabilities,
    recipeKey: resolvedRecipeKey,
    updatedAt: Date.now(),
  };

  if (existing) {
    await ctx.db.patch(existing._id, patch);
    return 'updated';
  }
  await ctx.db.insert('exerciseCatalog', patch);
  return 'created';
}

export const backfillFocusAreas = internalMutation({
  args: { dryRun: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const exercises = await ctx.db.query('exerciseCatalog').collect();
    const changes: Array<{
      exerciseId: string;
      name: string;
      nextPrimaryFocusAreas: string[];
      nextPrimaryTargetAreas: string[];
      nextSecondaryFocusAreas: string[];
      nextSecondaryTargetAreas: string[];
      previousPrimaryFocusAreas: string[] | null;
      previousPrimaryTargetAreas: string[] | null;
      previousSecondaryFocusAreas: string[] | null;
      previousSecondaryTargetAreas: string[] | null;
    }> = [];

    for (const exercise of exercises) {
      const next = resolveStoredFocusAreas(exercise);
      const previousPrimaryFocusAreas = exercise.primaryFocusAreas ?? null;
      const previousPrimaryTargetAreas = exercise.primaryTargetAreas ?? null;
      const previousSecondaryFocusAreas = exercise.secondaryFocusAreas ?? null;
      const previousSecondaryTargetAreas = exercise.secondaryTargetAreas ?? null;
      if (
        arraysEqual(previousPrimaryFocusAreas ?? [], next.primaryFocusAreas)
        && arraysEqual(previousPrimaryTargetAreas ?? [], next.primaryTargetAreas)
        && arraysEqual(previousSecondaryFocusAreas ?? [], next.secondaryFocusAreas)
        && arraysEqual(previousSecondaryTargetAreas ?? [], next.secondaryTargetAreas)
      ) {
        continue;
      }

      changes.push({
        exerciseId: exercise.exerciseId,
        name: exercise.name,
        nextPrimaryFocusAreas: next.primaryFocusAreas,
        nextPrimaryTargetAreas: next.primaryTargetAreas,
        nextSecondaryFocusAreas: next.secondaryFocusAreas,
        nextSecondaryTargetAreas: next.secondaryTargetAreas,
        previousPrimaryFocusAreas,
        previousPrimaryTargetAreas,
        previousSecondaryFocusAreas,
        previousSecondaryTargetAreas,
      });

      if (!args.dryRun) {
        await ctx.db.patch(exercise._id, {
          primaryFocusAreas: next.primaryFocusAreas,
          primaryTargetAreas: next.primaryTargetAreas,
          secondaryFocusAreas: next.secondaryFocusAreas,
          secondaryTargetAreas: next.secondaryTargetAreas,
          updatedAt: Date.now(),
        });
      }
    }

    const sourceExercises = args.dryRun
      ? exercises.map(exercise => ({ ...exercise, ...resolveStoredFocusAreas(exercise) }))
      : await ctx.db.query('exerciseCatalog').collect();
    const counts = exerciseFocusAreas.map(area => ({
      area,
      count: sourceExercises.filter(exercise => resolveStoredFocusAreas(exercise).primaryFocusAreas.includes(area)).length,
    }));
    const targetCounts = exerciseTargetAreas.map(area => ({
      area,
      count: sourceExercises.filter(exercise => resolveStoredFocusAreas(exercise).primaryTargetAreas.includes(area)).length,
    }));

    return {
      changed: changes.length,
      counts,
      dryRun: args.dryRun ?? false,
      sampleChanges: changes.slice(0, 40),
      scanned: exercises.length,
      targetCounts,
    };
  },
});

function resolveRowFocusAreas(row: typeof importRowValidator.type) {
  const primaryFocusAreas = normalizeExerciseFocusAreas(row.primaryFocusAreas);
  const secondaryFocusAreas = normalizeExerciseFocusAreas(row.secondaryFocusAreas);
  const primaryTargetAreas = normalizeExerciseTargetAreas(row.primaryTargetAreas);
  const secondaryTargetAreas = normalizeExerciseTargetAreas(row.secondaryTargetAreas);

  if (primaryFocusAreas.length > 0) {
    return { primaryFocusAreas, primaryTargetAreas, secondaryFocusAreas, secondaryTargetAreas };
  }

  return resolveExerciseFocusAreas(row);
}

function arraysEqual(left: string[], right: string[]) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}
