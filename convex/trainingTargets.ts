import { ConvexError, v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import type { MutationCtx, QueryCtx } from './_generated/server';
import { internalMutation, mutation, query } from './_generated/server';
import { requireViewerProfile } from './profiles';
import { loadProfileTimeZone } from './profileTimeZone';
import { normalizeTimeZone } from './localCalendar';
import { targetRuleValidator } from './targetValidators';
import { emptyTargetProgress, evaluateTargetProgress, isEligibleTargetEvidence, isTrainingDayMetric } from '../domains/goals/target-evaluation';

type TargetDoc = Doc<'trainingTargets'>;
type ActivityLog = Doc<'activityLogs'>;

export const list = query({
  args: { includeArchived: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const targets = args.includeArchived
      ? await ctx.db.query('trainingTargets').withIndex('by_profile_id_and_ends_at', q => q.eq('profileId', profile._id)).collect()
      : await collectVisibleTargets(ctx, profile._id);
    return targets.sort((a, b) => statusRank(a.status) - statusRank(b.status) || b.updatedAt - a.updatedAt);
  },
});

export const create = mutation({
  args: {
    endsAt: v.number(),
    notes: v.optional(v.string()),
    previewText: v.string(),
    rule: targetRuleValidator,
    startsAt: v.optional(v.number()),
    timeZone: v.optional(v.string()),
    title: v.string(),
  },
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const now = Date.now();
    const startsAt = args.startsAt ?? now;
    const timeZone = normalizeTimeZone(args.timeZone ?? await loadProfileTimeZone(ctx, profile._id));
    const endsAt = getEffectiveEndsAt({
      endsAt: args.endsAt,
      rule: args.rule,
      startsAt,
    });
    validateTargetInput({ ...args, endsAt, startsAt, timeZone });
    const initialProgress = emptyTargetProgress(args.rule);
    const targetId = await ctx.db.insert('trainingTargets', {
      createdAt: now,
      endsAt,
      ...(args.notes?.trim() ? { notes: args.notes.trim() } : {}),
      previewText: args.previewText.trim(),
      profileId: profile._id,
      progressSummary: initialProgress,
      rule: args.rule,
      startsAt,
      status: 'active',
      timeZone,
      title: args.title.trim(),
      updatedAt: now,
    });
    await evaluateTargetById(ctx, targetId, now);
    return await ctx.db.get(targetId);
  },
});

export const completeManually = mutation({
  args: { completionNote: v.optional(v.string()), targetId: v.id('trainingTargets') },
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const target = await getOwnedTarget(ctx, args.targetId, profile._id);
    // Archive wins if both land. Completing an archived or missed goal would put it back on the list.
    if (target.status !== 'active') return target;
    const now = Date.now();
    await ctx.db.patch(target._id, {
      completedAt: now,
      completionNote: args.completionNote?.trim() || undefined,
      completionSource: 'manual',
      status: 'completed',
      updatedAt: now,
    });
    return await ctx.db.get(target._id);
  },
});

export const archive = mutation({
  args: { targetId: v.id('trainingTargets') },
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const target = await getOwnedTarget(ctx, args.targetId, profile._id);
    if (target.status === 'archived') return { archived: true };
    const now = Date.now();
    await ctx.db.patch(target._id, { archivedAt: now, status: 'archived', updatedAt: now });
    return { archived: true };
  },
});

export const recompute = mutation({
  args: { targetId: v.id('trainingTargets') },
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const target = await getOwnedTarget(ctx, args.targetId, profile._id);
    return await evaluateTargetById(ctx, target._id, Date.now());
  },
});

export const refreshActive = mutation({
  args: {},
  handler: async ctx => {
    const profile = await requireViewerProfile(ctx);
    await evaluateActiveTargetsForProfile(ctx, profile._id);
    return { refreshed: true };
  },
});

/** Logs are the source of truth. Recompute active goals, and verified completions whose cited sets are gone. */
export const refreshAfterSessionDeleted = internalMutation({
  args: { profileId: v.id('profiles') },
  returns: v.null(),
  handler: async (ctx, args) => {
    const now = Date.now();
    await evaluateActiveTargetsForProfile(ctx, args.profileId, now);
    await recomputeVerifiedTargetsWithRemovedEvidence(ctx, args.profileId, now);
    return null;
  },
});

export async function evaluateActiveTargetsForProfile(ctx: MutationCtx, profileId: Id<'profiles'>, now = Date.now()) {
  const targets = await ctx.db
    .query('trainingTargets')
    .withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId).eq('status', 'active'))
    .collect();

  for (const target of targets) {
    await evaluateTarget(ctx, target, now);
  }
}

async function collectVisibleTargets(ctx: QueryCtx, profileId: Id<'profiles'>) {
  const statuses: TargetDoc['status'][] = ['active', 'completed', 'missed'];
  const groups = await Promise.all(
    statuses.map(status => ctx.db.query('trainingTargets').withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId).eq('status', status)).collect()),
  );
  return groups.flat();
}

async function getOwnedTarget(ctx: QueryCtx | MutationCtx, targetId: Id<'trainingTargets'>, profileId: Id<'profiles'>) {
  const target = await ctx.db.get(targetId);
  if (!target || target.profileId !== profileId) throw new ConvexError('Goal not found.');
  return target;
}

async function evaluateTargetById(ctx: MutationCtx, targetId: Id<'trainingTargets'>, now: number) {
  const target = await ctx.db.get(targetId);
  if (!target) throw new ConvexError('Goal not found.');
  return await evaluateTarget(ctx, target, now);
}

async function recomputeVerifiedTargetsWithRemovedEvidence(ctx: MutationCtx, profileId: Id<'profiles'>, now: number) {
  const completed = await ctx.db
    .query('trainingTargets')
    .withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId).eq('status', 'completed'))
    .collect();
  for (const target of completed) {
    if (target.completionSource === 'manual') continue;
    if (!(await verifiedEvidenceIsMissing(ctx, target))) continue;
    await evaluateTarget(ctx, target, now);
  }
}

async function verifiedEvidenceIsMissing(ctx: MutationCtx, target: TargetDoc) {
  const evidenceIds = target.verifiedSnapshot?.evidenceActivityLogIds ?? [];
  if (evidenceIds.length === 0) return true;
  for (const evidenceId of evidenceIds) {
    const log = await ctx.db.get(evidenceId);
    if (!log || log.loggedAt < target.startsAt || log.loggedAt > target.endsAt) return true;
  }
  return false;
}

async function evaluateTarget(ctx: MutationCtx, target: TargetDoc, now: number) {
  // A manual completion is a decision. Every other completion follows the logs that remain.
  if (target.status !== 'active' && !(target.status === 'completed' && target.completionSource !== 'manual')) return target;
  const logs = await queryEvidenceLogs(ctx, target);
  const effectiveEndsAt = getEffectiveEndsAt(target);
  const result = evaluateTargetProgress({ ...target, endsAt: effectiveEndsAt }, logs, now);
  const patch: Partial<TargetDoc> = { lastEvaluatedAt: now, progressSummary: result.progressSummary, updatedAt: now };
  if (result.completed) {
    if (target.status !== 'completed') {
      patch.completedAt = now;
      patch.completionSource = 'verified';
      patch.status = 'completed';
    }
    patch.verifiedSnapshot = result.verifiedSnapshot
      ? {
          ...result.verifiedSnapshot,
          evidenceActivityLogIds: result.verifiedSnapshot.evidenceActivityLogIds as Id<'activityLogs'>[],
        }
      : undefined;
  } else if (now > effectiveEndsAt) {
    patch.missedAt = now;
    patch.status = 'missed';
    patch.completedAt = undefined;
    patch.completionSource = undefined;
    patch.completionNote = undefined;
    patch.verifiedSnapshot = undefined;
  } else if (target.status === 'completed') {
    patch.status = 'active';
    patch.completedAt = undefined;
    patch.completionSource = undefined;
    patch.completionNote = undefined;
    patch.verifiedSnapshot = undefined;
  }
  await ctx.db.patch(target._id, patch);
  return await ctx.db.get(target._id);
}

async function queryEvidenceLogs(ctx: MutationCtx, target: TargetDoc) {
  const base = target.rule.exerciseCatalogId
    ? await queryExerciseTargetEvidenceLogs(ctx, target)
    : await ctx.db.query('activityLogs').withIndex('by_profile_id_and_logged_at', q =>
        q.eq('profileId', target.profileId).gte('loggedAt', target.startsAt).lte('loggedAt', target.endsAt),
      ).collect();
  return base.filter(isEligibleTargetEvidence);
}

async function queryExerciseTargetEvidenceLogs(ctx: MutationCtx, target: TargetDoc) {
  const targetExerciseId = target.rule.exerciseCatalogId as Id<'exerciseCatalog'>;
  const targetExercise = await ctx.db.get(targetExerciseId);
  const equivalentExerciseIds = targetExercise
    ? await getEquivalentExerciseIds(ctx, targetExercise)
    : [targetExerciseId];
  const groups = await Promise.all(
    equivalentExerciseIds.map(exerciseCatalogId =>
      ctx.db.query('activityLogs').withIndex('by_profile_id_and_exercise_catalog_id_and_logged_at', q =>
        q.eq('profileId', target.profileId).eq('exerciseCatalogId', exerciseCatalogId).gte('loggedAt', target.startsAt).lte('loggedAt', target.endsAt),
      ).collect(),
    ),
  );

  return groups.flat();
}

async function getEquivalentExerciseIds(ctx: MutationCtx, exercise: Doc<'exerciseCatalog'>) {
  const equivalent = await ctx.db
    .query('exerciseCatalog')
    .withIndex('by_canonical_family', q => q.eq('canonicalFamily', exercise.canonicalFamily))
    .collect();
  const ids = new Set<Id<'exerciseCatalog'>>();

  ids.add(exercise._id);
  for (const candidate of equivalent) {
    if (candidate.recipeKey === exercise.recipeKey && candidate.isSupportedInLiveSession) {
      ids.add(candidate._id);
    }
  }

  return Array.from(ids);
}

function statusRank(status: TargetDoc['status']) { return status === 'active' ? 0 : status === 'completed' ? 1 : status === 'missed' ? 2 : 3; }

function getEffectiveEndsAt(target: { endsAt: number; rule: TargetDoc['rule']; startsAt: number }) {
  const periodCount = target.rule.periodCount;
  if ((target.rule.cadence !== 'daily' && target.rule.cadence !== 'weekly') || !periodCount) {
    return target.endsAt;
  }

  const periodMs = target.rule.cadence === 'daily'
    ? 24 * 60 * 60 * 1000
    : 7 * 24 * 60 * 60 * 1000;
  return target.startsAt + Math.max(1, Math.round(periodCount)) * periodMs - 1;
}

function validateTargetInput(args: { endsAt: number; notes?: string; previewText: string; rule: TargetDoc['rule']; startsAt: number; timeZone?: string; title: string }) {
  if (!args.title.trim() || args.title.length > 80) throw new ConvexError('Goal title must be 1-80 characters.');
  if (!args.previewText.trim() || args.previewText.length > 180) throw new ConvexError('Goal preview must be 1-180 characters.');
  if (args.notes && args.notes.length > 500) throw new ConvexError('Goal notes must be 500 characters or fewer.');
  if (!Number.isFinite(args.startsAt) || !Number.isFinite(args.endsAt) || args.endsAt <= args.startsAt) throw new ConvexError('Goal needs a valid time boundary.');
  normalizeTimeZone(args.timeZone);
  if (!Number.isFinite(args.rule.threshold) || args.rule.threshold <= 0) throw new ConvexError('Goal threshold must be positive.');
  if (isTrainingDayMetric(args.rule.metricKind) === Boolean(args.rule.exerciseCatalogId)) throw new ConvexError('Exercise goals need an exercise; training-day goals cannot have one.');
}
