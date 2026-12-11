import { canUseExercise } from './reedTrainingContext';
import { closeChapterForSession } from './reedChapters';
import { ConvexError, v } from 'convex/values';
import {
  query,
  mutation,
  internalMutation,
  internalQuery,
  type QueryCtx,
  type MutationCtx,
} from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { internal } from './_generated/api';
import { localDayNumber, normalizeTimeZone } from './localCalendar';
import { loadProfileTimeZone } from './profileTimeZone';
import { requireViewerProfile } from './profiles';
import type { OwnExercise } from '../domains/workout/own-exercises';
import { resolveCatalogRecipeKey } from '../domains/workout/recipes';
import { planSchema } from '../reed-engine/proposals';
import { checkedMetrics, describeExercises, prescribe, problemOf } from './reedExercises';
import { plannedExerciseValidator, plannedStatusValidator } from './plannedSessionValues';

export async function activeSession(ctx: QueryCtx | MutationCtx, profileId: Id<'profiles'>) {
  return ctx.db
    .query('liveSessions')
    .withIndex('by_profile_id_and_status', (q) =>
      q.eq('profileId', profileId).eq('status', 'active'),
    )
    .unique();
}

const MAX_SETS = 10;
const MAX_REST_SECONDS = 600;

/** The exercises of a plan, ready to do: each still exists and its targets still make sense. */
export async function validatePlannedExercises(ctx: QueryCtx, profileId: Id<'profiles'>, exercises: Doc<'plannedSessions'>['exercises']) {
  if (!exercises.length || exercises.length > 12) throw new ConvexError('Plans require 1–12 exercises.');
  return await Promise.all(exercises.map(async ({ exerciseCatalogId, targets }) => {
    const exercise = await ctx.db.get(exerciseCatalogId);
    const recipeKey = exercise?.isSupportedInLiveSession && canUseExercise(exercise, profileId) ? resolveCatalogRecipeKey(exercise) : null;
    if (!exercise || !recipeKey) throw new ConvexError('An exercise is unavailable. Ask Reed to repair the plan.');
    if (!targets.length || targets.length > MAX_SETS) throw new ConvexError(`Exercises require 1–${MAX_SETS} target sets.`);
    for (const target of targets) {
      checkedMetrics(recipeKey, target.metrics, exercise);
      if (!Number.isInteger(target.restSeconds) || target.restSeconds < 0 || target.restSeconds > MAX_REST_SECONDS) throw new ConvexError('Invalid rest guidance.');
    }
    return { exercise, recipeKey };
  }));
}

/** A plan Reed wants to propose in this reply, checked, or why it can't be. `drafts` are the exercises he made in the same turn. */
export async function prepareChatPlan(
  ctx: MutationCtx,
  profileId: Id<'profiles'>,
  raw: unknown,
  user: Doc<'reedMessages'>,
  assistant: Doc<'reedMessages'>,
  drafts: readonly OwnExercise[] = [],
) {
  const refuse = (error: string) => ({ ok: false as const, error });
  if (!isReplyTo(user, assistant, profileId)) return refuse('Plans can only be proposed in reply to the person.');
  const parsed = planSchema.safeParse(raw);
  if (!parsed.success) return refuse(`The plan is not filled in right: ${parsed.error.issues.map(({ message, path }) => `${path.join('.')} ${message}`).join('; ')}.`);
  const input = parsed.data;
  const id = input.plannedSessionId ? ctx.db.normalizeId('plannedSessions', input.plannedSessionId) : null;
  const existing = id ? await ctx.db.get(id) : null;
  if (input.plannedSessionId) {
    if (!existing || existing.profileId !== profileId || existing.status !== 'ready') return refuse('That plan is no longer there to revise. Propose a new one without plannedSessionId.');
    if (input.expectedRevision !== existing.revision) return refuse(`That plan has changed: it is at revision ${existing.revision} now. Look at it again in planning_options before revising it.`);
  }
  try {
    const exercises = [];
    for (const entry of input.exercises) exercises.push(await prescribe(ctx, profileId, entry, drafts));
    return {
      ok: true as const,
      existing,
      title: input.title,
      scheduledForAt: input.scheduledForAt === null ? undefined : (input.scheduledForAt ?? existing?.scheduledForAt),
      exercises,
    };
  } catch (error) {
    return refuse(problemOf(error));
  }
}

/** Whether `assistant` is Reed's answer to this person's `user` message: the only place he proposes anything. */
export function isReplyTo(user: Doc<'reedMessages'>, assistant: Doc<'reedMessages'>, profileId: Id<'profiles'>) {
  return user.role === 'user' && user.profileId === profileId && user.threadId === assistant.threadId && assistant.source !== 'background_coach';
}

export async function saveChatPlan(
  ctx: MutationCtx,
  profileId: Id<'profiles'>,
  sourceMessageId: Id<'reedMessages'>,
  prepared: Extract<Awaited<ReturnType<typeof prepareChatPlan>>, { ok: true }>,
) {
  const { existing, scheduledForAt, title } = prepared;
  const exercises = prepared.exercises.map(({ exerciseCatalogId, note, targets }) => {
    if (!exerciseCatalogId) throw new ConvexError('An exercise in this plan was never saved.');
    return { exerciseCatalogId, note, targets };
  });
  const fields = {
    exercises,
    scheduledForAt,
    title,
    revision: (existing?.revision ?? 0) + 1,
    updatedAt: Date.now(),
    sourceMessageId,
  };
  if (existing) {
    await ctx.db.patch(existing._id, fields);
    return existing._id;
  }
  return ctx.db.insert('plannedSessions', {
    ...fields,
    profileId,
    status: 'ready',
    creator: 'reed',
    createdAt: Date.now(),
  });
}

const cardValidator = v.object({
  plannedSessionId: v.id('plannedSessions'),
  title: v.string(),
  scheduledForAt: v.union(v.number(), v.null()),
  revision: v.number(),
  status: plannedStatusValidator,
  liveSessionId: v.union(v.id('liveSessions'), v.null()),
  timeZone: v.string(),
  continueSessionId: v.union(v.id('liveSessions'), v.null()),
  estimatedDurationMinutes: v.number(),
  availability: v.union(v.literal('available'), v.literal('repair_required')),
  exercises: v.array(
    v.object({
      ...plannedExerciseValidator.fields,
      exerciseName: v.string(),
      available: v.boolean(),
    }),
  ),
});
/** About how long a set takes. */
function secondsOfWork(metrics: Record<string, number>) {
  const { duration, leftDuration, leftReps, reps, rightDuration, rightReps, time } = metrics;
  if (leftDuration !== undefined) return leftDuration + (rightDuration ?? 0);
  return duration ?? time ?? (leftReps !== undefined ? leftReps + (rightReps ?? 0) : reps ?? 8) * 4;
}

async function card(ctx: QueryCtx, plan: Doc<'plannedSessions'>) {
  let available = true;
  try {
    await validatePlannedExercises(ctx, plan.profileId, plan.exercises);
  } catch {
    available = false;
  }
  const exercises = await Promise.all(
    plan.exercises.map(async (entry) => {
      const catalog = await ctx.db.get(entry.exerciseCatalogId);
      return {
        ...entry,
        exerciseName: catalog?.name ?? 'Unavailable exercise',
        available: !!catalog?.isSupportedInLiveSession && !!resolveCatalogRecipeKey(catalog),
      };
    }),
  );
  const seconds = plan.exercises.reduce(
    (sum, entry) =>
      sum +
      entry.targets.reduce(
        (n, target, index) =>
          n +
          secondsOfWork(target.metrics) +
          (index < entry.targets.length - 1 ? target.restSeconds : 0),
        0,
      ),
    0,
  );
  return {
    timeZone: await loadProfileTimeZone(ctx, plan.profileId),
    plannedSessionId: plan._id,
    title: plan.title,
    scheduledForAt: plan.scheduledForAt ?? null,
    revision: plan.revision,
    status: plan.status,
    liveSessionId: plan.liveSessionId ?? null,
    continueSessionId: (await activeSession(ctx, plan.profileId))?._id ?? null,
    estimatedDurationMinutes: Math.ceil(seconds / 60),
    availability: available ? ('available' as const) : ('repair_required' as const),
    exercises,
  };
}
export const getPlannedSession = query({
  args: { plannedSessionId: v.id('plannedSessions') },
  returns: v.union(v.null(), cardValidator),
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const plan = await ctx.db.get(args.plannedSessionId);
    return plan?.profileId === profile._id && plan.status !== 'dismissed' ? card(ctx, plan) : null;
  },
});
export const listPlannedSessions = query({
  args: {},
  returns: v.array(cardValidator),
  handler: async (ctx) => {
    const profile = await requireViewerProfile(ctx);
    const plans = await ctx.db
      .query('plannedSessions')
      .withIndex('by_profile_status_time', (q) =>
        q.eq('profileId', profile._id).eq('status', 'ready'),
      )
      .order('desc')
      .take(20);
    return Promise.all(plans.map((plan) => card(ctx, plan)));
  },
});
export const dismissPlannedSession = mutation({
  args: { plannedSessionId: v.id('plannedSessions') },
  returns: v.null(),
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const plan = await ctx.db.get(args.plannedSessionId);
    if (!plan || plan.profileId !== profile._id) throw new ConvexError('Plan not found.');
    if (plan.status === 'ready')
      await ctx.db.patch(plan._id, { status: 'dismissed', updatedAt: Date.now() });
    return null;
  },
});
export const startPlannedSession = mutation({
  args: { plannedSessionId: v.id('plannedSessions'), expectedRevision: v.number() },
  returns: v.object({
    state: v.union(v.literal('started'), v.literal('continue_current')),
    sessionId: v.id('liveSessions'),
  }),
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const plan = await ctx.db.get(args.plannedSessionId);
    if (!plan || plan.profileId !== profile._id || plan.status === 'dismissed')
      throw new ConvexError('Plan not found.');
    if (plan.status === 'completed') throw new ConvexError('This plan is already done.');
    if (plan.status === 'expired') throw new ConvexError('This plan expired. Ask Reed for a fresh one.');
    if (plan.status === 'started') {
      const linked = plan.liveSessionId ? await ctx.db.get(plan.liveSessionId) : null;
      if (linked?.status === 'active') return { state: 'started' as const, sessionId: linked._id };
      // A finished workout used to leave the plan started. Don't open a second session for it.
      await ctx.db.patch(plan._id, { status: 'completed', updatedAt: Date.now() });
      throw new ConvexError('This plan is already done.');
    }
    if (!Number.isInteger(args.expectedRevision) || args.expectedRevision !== plan.revision)
      throw new ConvexError('Plan changed. Review the latest revision before starting.');
    const current = await activeSession(ctx, profile._id);
    if (current) return { state: 'continue_current' as const, sessionId: current._id };
    const resolved = await validatePlannedExercises(ctx, profile._id, plan.exercises);
    const now = Date.now();
    const sessionId = await ctx.db.insert('liveSessions', {
      profileId: profile._id,
      status: 'active',
      activeProcess: null,
      startedAt: now,
      sourcePlannedSessionId: plan._id,
      sourcePlannedSessionRevision: plan.revision,
    });
    await closeChapterForSession(ctx, profile._id, sessionId, now, 'session_started');
    let first: Id<'liveSessionExercises'> | undefined;
    for (const [position, entry] of plan.exercises.entries()) {
      const { exercise, recipeKey } = resolved[position];
      const id = await ctx.db.insert('liveSessionExercises', {
        sessionId,
        profileId: profile._id,
        addedAt: now,
        position,
        exerciseCatalogId: exercise._id,
        exerciseName: exercise.name,
        exerciseClass: exercise.exerciseClass,
        recipeKey,
        countUnit: exercise.countUnit,
        modifierCapabilities: exercise.modifierCapabilities,
        defaultSummaryFormat: exercise.defaultSummaryFormat,
        note: entry.note,
        targetDefaults: entry.targets,
      });
      first ??= id;
    }
    await ctx.db.patch(sessionId, { activeSessionExerciseId: first });
    await ctx.db.patch(plan._id, { status: 'started', liveSessionId: sessionId, updatedAt: now });
    return { state: 'started' as const, sessionId };
  },
});

const RECENT_LOGS = 400;
const EXERCISES_SHOWN = 30;

/** What Reed starts a plan from: the plans waiting, and the exercises they know. The rest he searches for. */
export const loadPlanningContext = internalQuery({
  args: { profileId: v.id('profiles') },
  handler: async (ctx, { profileId }) => {
    const plans = await ctx.db
      .query('plannedSessions')
      .withIndex('by_profile_status_time', (q) => q.eq('profileId', profileId).eq('status', 'ready'))
      .order('desc')
      .take(5);
    const logs = await ctx.db
      .query('activityLogs')
      .withIndex('by_profile_id_and_logged_at', (q) => q.eq('profileId', profileId))
      .order('desc')
      .take(RECENT_LOGS);
    const own = await ctx.db
      .query('exerciseCatalog')
      .withIndex('by_owner_id', (q) => q.eq('ownerId', profileId))
      .order('desc')
      .take(EXERCISES_SHOWN);
    const known = [...new Set([...logs.map((log) => log.exerciseCatalogId), ...own.map((row) => row._id)])];
    const rows = await Promise.all(known.slice(0, EXERCISES_SHOWN + own.length).map((id) => ctx.db.get(id)));
    return {
      plans: await Promise.all(
        plans.map(async (plan) => ({
          plannedSessionId: plan._id,
          title: plan.title,
          revision: plan.revision,
          exercises: await Promise.all(
            plan.exercises.map(async ({ exerciseCatalogId, note, targets }) => ({
              exerciseId: exerciseCatalogId,
              name: (await ctx.db.get(exerciseCatalogId))?.name ?? 'Unavailable exercise',
              sets: targets.length,
              restSeconds: targets[0]?.restSeconds ?? 0,
              targets: targets.map(({ metrics }) => metrics),
              ...(note ? { note } : {}),
            })),
          ),
        })),
      ),
      exercises: await describeExercises(ctx, profileId, rows.filter((row) => row !== null)),
    };
  },
});

const UNSCHEDULED_PLAN_DAYS = 7;
const EXPIRE_BATCH = 100;

/**
 * Whether a ready plan has gone stale: a scheduled plan once its local day has passed, an
 * unscheduled one a week after it was last written.
 */
export function isPlanExpired(plan: Pick<Doc<'plannedSessions'>, 'scheduledForAt' | 'updatedAt'>, now: number, timeZone: string) {
  if (plan.scheduledForAt === undefined) return now - plan.updatedAt > UNSCHEDULED_PLAN_DAYS * 86_400_000;
  const zone = normalizeTimeZone(timeZone);
  return localDayNumber(now, zone) > localDayNumber(plan.scheduledForAt, zone);
}

/** Daily: ready plans nobody started expire (docs/state-machines.md §2). Continues itself while a full batch expired something. */
export const expireStalePlans = internalMutation({
  args: { now: v.optional(v.number()) },
  returns: v.object({ expired: v.number() }),
  handler: async (ctx, args) => {
    const now = args.now ?? Date.now();
    const [scheduled, unscheduled] = await Promise.all([
      ctx.db.query('plannedSessions').withIndex('by_status_and_scheduled_for_at_and_updated_at', (q) => q.eq('status', 'ready').gte('scheduledForAt', 0).lt('scheduledForAt', now)).take(EXPIRE_BATCH),
      ctx.db.query('plannedSessions').withIndex('by_status_and_scheduled_for_at_and_updated_at', (q) => q.eq('status', 'ready').eq('scheduledForAt', undefined).lt('updatedAt', now - UNSCHEDULED_PLAN_DAYS * 86_400_000)).take(EXPIRE_BATCH),
    ]);
    const zones = new Map<Id<'profiles'>, string>();
    let expired = 0;
    for (const plan of [...scheduled, ...unscheduled]) {
      if (!zones.has(plan.profileId)) zones.set(plan.profileId, await loadProfileTimeZone(ctx, plan.profileId));
      if (!isPlanExpired(plan, now, zones.get(plan.profileId)!)) continue;
      await ctx.db.patch(plan._id, { status: 'expired', updatedAt: now });
      expired += 1;
    }
    const full = scheduled.length === EXPIRE_BATCH || unscheduled.length === EXPIRE_BATCH;
    if (full && expired > 0) await ctx.scheduler.runAfter(0, internal.plannedSessions.expireStalePlans, { now });
    return { expired };
  },
});
