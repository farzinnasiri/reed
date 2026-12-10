import { ConvexError, v } from 'convex/values';
import { mutation, query } from './_generated/server';
import type { Doc } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { requireViewerProfile } from './profiles';
import { buildQuickLogMetrics } from '../domains/workout/quick-log-intake';
import { resolveExerciseFocusAreas } from '../domains/workout/exercise-focus';
import { insertQuickLogActivity } from './workout/setLogging';
import { recordUserAction } from './speakingGate';
import { summarizeMetrics } from '../domains/workout/recipes';

type PresetSeed = {
  key: string;
  label: string;
  group: 'strength' | 'cardio' | 'recovery';
  inputKind: 'reps' | 'duration' | 'duration_or_distance';
  sortOrder: number;
  exercise: {
    exerciseId: string;
    name: string;
    canonicalFamily: string;
    recipeKey: Doc<'quickLogPresets'>['recipeKey'];
    rawMetricRecipe: string;
    exerciseClass: string;
    isHold: boolean;
    isCardio: boolean;
    usesBodyweight: boolean;
    bodyweightLoadFactor?: number;
    mainMuscleGroups: string[];
    movementPatterns: string[];
    equipment?: string[];
    contextTags?: string[];
  };
};

const QUICK_LOG_PRESETS: PresetSeed[] = [
  strengthPreset('push_ups', 'Push-ups', 10, 'push-up', 'Push-Up', 'push-up', 0.64, ['pecs', 'triceps', 'front delts'], ['horizontal-push']),
  strengthPreset('pull_ups', 'Pull-ups', 20, 'pull-up', 'Pull-Up', 'pull-up', 0.95, ['lats', 'biceps'], ['vertical-pull'], ['pull-up-bar']),
  strengthPreset('dips', 'Dips', 30, 'dip', 'Dip', 'dip', 0.87, ['lower pecs', 'triceps'], ['vertical-push'], ['dip-bars']),
  strengthPreset('air_squats', 'Air squats', 40, 'air-squat', 'Air Squat', 'squat', 0.7, ['quads', 'glute max'], ['squat']),
  {
    key: 'plank',
    label: 'Plank',
    group: 'strength',
    inputKind: 'duration',
    sortOrder: 50,
    exercise: baseExercise({
      canonicalFamily: 'plank',
      exerciseClass: 'hold',
      exerciseId: 'plank',
      isCardio: false,
      isHold: true,
      mainMuscleGroups: ['core'],
      movementPatterns: ['core-stability'],
      name: 'Plank',
      rawMetricRecipe: 'duration+rpe',
      recipeKey: 'hold',
      usesBodyweight: true,
    }),
  },
  cardioPreset('walk', 'Walk', 100, 'walk', 'Walk', 'walking'),
  cardioPreset('run', 'Run', 110, 'run', 'Run', 'running'),
  cardioPreset('cycle', 'Cycle', 120, 'cycle', 'Cycle', 'cycling'),
  recoveryPreset('mobility', 'Mobility', 200, 'mobility', 'Mobility'),
  recoveryPreset('stretching', 'Stretching', 210, 'stretching', 'Stretching'),
];

export const listPresets = query({
  args: {},
  handler: async ctx => {
    await requireViewerProfile(ctx);
    const presets = await ctx.db
      .query('quickLogPresets')
      .withIndex('by_enabled_and_sort_order', q => q.eq('isEnabled', true))
      .collect();

    return presets.map(preset => ({
      _id: preset._id,
      group: preset.group,
      inputKind: preset.inputKind,
      key: preset.key,
      label: preset.label,
      sortOrder: preset.sortOrder,
    }));
  },
});

const recentQuickLogValidator = v.object({
  _id: v.id('activityLogs'),
  exerciseName: v.string(),
  loggedAt: v.number(),
  summary: v.string(),
});

export const listRecentActivity = query({
  args: { limit: v.optional(v.number()), sinceLoggedAt: v.optional(v.number()), beforeLoggedAt: v.optional(v.number()) },
  returns: v.object({
    logs: v.array(recentQuickLogValidator),
    nextBeforeLoggedAt: v.union(v.number(), v.null()),
  }),
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const limit = Math.max(1, Math.min(args.limit ?? 40, 80));
    const logs = await ctx.db
      .query('activityLogs')
      .withIndex('by_profile_id_and_source_and_logged_at', q => {
        const owned = q.eq('profileId', profile._id).eq('source', 'quick_log');
        const lower = args.sinceLoggedAt === undefined ? owned : owned.gte('loggedAt', args.sinceLoggedAt);
        return args.beforeLoggedAt === undefined ? lower : lower.lt('loggedAt', args.beforeLoggedAt);
      })
      .order('desc')
      .take(limit + 1);
    const page = logs.slice(0, limit);

    return {
      logs: await Promise.all(
        page.map(async logEntry => {
          const exercise = await ctx.db.get(logEntry.exerciseCatalogId);

          return {
            _id: logEntry._id,
            exerciseName: exercise?.name ?? 'Quick log',
            loggedAt: logEntry.loggedAt,
            summary: summarizeMetrics(logEntry.recipeKey, logEntry.metrics),
          };
        }),
      ),
      nextBeforeLoggedAt: logs.length > limit ? page.at(-1)?.loggedAt ?? null : null,
    };
  },
});

export const ensurePresets = mutation({
  args: {},
  handler: async ctx => {
    await requireViewerProfile(ctx);
    let upserted = 0;

    for (const seed of QUICK_LOG_PRESETS) {
      const exerciseCatalogId = await upsertExercise(ctx, seed.exercise);
      const existing = await ctx.db
        .query('quickLogPresets')
        .withIndex('by_key', q => q.eq('key', seed.key))
        .unique();
      const patch = {
        exerciseCatalogId,
        group: seed.group,
        inputKind: seed.inputKind,
        isEnabled: true,
        key: seed.key,
        label: seed.label,
        recipeKey: seed.exercise.recipeKey,
        sortOrder: seed.sortOrder,
      };

      if (existing) {
        await ctx.db.patch(existing._id, patch);
      } else {
        await ctx.db.insert('quickLogPresets', patch);
      }
      upserted += 1;
    }

    return { upserted };
  },
});

export const log = mutation({
  args: {
    distanceKm: v.union(v.number(), v.null()),
    durationSeconds: v.union(v.number(), v.null()),
    presetId: v.id('quickLogPresets'),
    reps: v.union(v.number(), v.null()),
  },
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const preset = await ctx.db.get(args.presetId);

    if (!preset || !preset.isEnabled) {
      throw new ConvexError('Quick log preset is unavailable.');
    }

    const metrics = buildMetrics(preset, args);
    const loggedAt = Date.now();

    await insertQuickLogActivity(ctx, {
      loggedAt,
      metrics,
      preset,
      profileId: profile._id,
    });
    await recordUserAction(ctx, profile._id, loggedAt);

    return { logged: true };
  },
});

export const remove = mutation({
  args: { logId: v.id('activityLogs') },
  returns: v.null(),
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const log = await ctx.db.get(args.logId);
    if (!log || log.profileId !== profile._id || log.source !== 'quick_log') throw new ConvexError('Quick log not found.');
    await ctx.db.delete(log._id);
    return null;
  },
});

function buildMetrics(
  preset: Doc<'quickLogPresets'>,
  args: { distanceKm: number | null; durationSeconds: number | null; reps: number | null },
) {
  try {
    return buildQuickLogMetrics(preset.inputKind, args);
  } catch (error) {
    throw new ConvexError(error instanceof Error ? error.message : 'Quick log input is invalid.');
  }
}

async function upsertExercise(ctx: MutationCtx, exercise: PresetSeed['exercise']) {
  const existing = await ctx.db
    .query('exerciseCatalog')
    .withIndex('by_exercise_id', q => q.eq('exerciseId', exercise.exerciseId))
    .unique();
  const contextTags = exercise.contextTags ?? ['quick-log'];
  const equipment = exercise.equipment ?? ['none'];
  const primaryModality = exercise.isCardio ? 'cardio' : exercise.isHold ? 'hold' : 'strength';
  const focusAreas = resolveExerciseFocusAreas({
    ...exercise,
    contextTags,
    equipment,
    primaryModality,
    secondaryMuscleGroups: [],
    skillTags: [],
  });
  const patch = {
    aliases: [exercise.name],
    ...(exercise.bodyweightLoadFactor === undefined ? {} : { bodyweightLoadFactor: exercise.bodyweightLoadFactor }),
    canonicalFamily: exercise.canonicalFamily,
    contextTags,
    discoveryTags: ['quick-log'],
    equipment,
    exerciseClass: exercise.exerciseClass,
    exerciseId: exercise.exerciseId,
    isCardio: exercise.isCardio,
    isHold: exercise.isHold,
    isSupportedInLiveSession: true,
    jointsEmphasized: [],
    laterality: 'bilateral',
    loadType: exercise.usesBodyweight ? 'bodyweight' : 'none',
    mainMuscleGroups: exercise.mainMuscleGroups,
    movementPatterns: exercise.movementPatterns,
    name: exercise.name,
    notes: 'Quick log preset exercise.',
    primaryFocusAreas: focusAreas.primaryFocusAreas,
    primaryTargetAreas: focusAreas.primaryTargetAreas,
    primaryModality,
    rawMetricRecipe: exercise.rawMetricRecipe,
    recipeKey: exercise.recipeKey,
    searchText: `${exercise.name} ${exercise.canonicalFamily} quick log`,
    secondaryMuscleGroups: [],
    secondaryFocusAreas: focusAreas.secondaryFocusAreas,
    secondaryTargetAreas: focusAreas.secondaryTargetAreas,
    skillTags: [],
    supportsLiveTracking: false,
    updatedAt: Date.now(),
    usesBodyweight: exercise.usesBodyweight,
  };

  if (existing) {
    await ctx.db.patch(existing._id, patch);
    return existing._id;
  }

  return await ctx.db.insert('exerciseCatalog', patch);
}

function strengthPreset(
  key: string,
  label: string,
  sortOrder: number,
  exerciseId: string,
  name: string,
  canonicalFamily: string,
  bodyweightLoadFactor: number,
  mainMuscleGroups: string[],
  movementPatterns: string[],
  equipment?: string[],
): PresetSeed {
  return {
    key,
    label,
    group: 'strength',
    inputKind: 'reps',
    sortOrder,
    exercise: baseExercise({
      bodyweightLoadFactor,
      canonicalFamily,
      equipment,
      exerciseClass: 'calisthenics',
      exerciseId,
      isCardio: false,
      isHold: false,
      mainMuscleGroups,
      movementPatterns,
      name,
      rawMetricRecipe: 'reps+rpe',
      recipeKey: 'bodyweight_reps',
      usesBodyweight: true,
    }),
  };
}

function cardioPreset(key: string, label: string, sortOrder: number, exerciseId: string, name: string, family: string): PresetSeed {
  return {
    key,
    label,
    group: 'cardio',
    inputKind: 'duration_or_distance',
    sortOrder,
    exercise: baseExercise({
      canonicalFamily: family,
      exerciseClass: 'cardio-live',
      exerciseId,
      isCardio: true,
      isHold: false,
      mainMuscleGroups: ['cardiorespiratory system'],
      movementPatterns: ['locomotion'],
      name,
      rawMetricRecipe: 'duration+distance',
      recipeKey: 'cardio_live_duration_distance',
      usesBodyweight: false,
    }),
  };
}

function recoveryPreset(key: string, label: string, sortOrder: number, exerciseId: string, name: string): PresetSeed {
  return {
    key,
    label,
    group: 'recovery',
    inputKind: 'duration',
    sortOrder,
    exercise: baseExercise({
      canonicalFamily: exerciseId,
      exerciseClass: 'mobility',
      exerciseId,
      isCardio: false,
      isHold: true,
      mainMuscleGroups: ['other'],
      movementPatterns: ['mobility'],
      name,
      rawMetricRecipe: 'duration+rpe',
      recipeKey: 'hold',
      usesBodyweight: false,
    }),
  };
}

function baseExercise(exercise: PresetSeed['exercise']) {
  return exercise;
}
