import { ConvexError, v } from 'convex/values';
import {
  query,
  mutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { requireViewerProfile } from './profiles';
import type { OwnExercise } from '../domains/workout/own-exercises';
import { workoutChangeSchema } from '../reed-engine/proposals';
import { activeSession, isReplyTo, validatePlannedExercises } from './plannedSessions';
import { prescribe, problemOf } from './reedExercises';
import { insertSessionExercise, openAddedExercise, type ActiveSession } from './workout/rows';
import { applyUnloggedSwap, snapshotOf, swapSafetyReason } from './workout/swap';
import { actionStatusValidator, sessionActionFields } from './reedSessionActionValues';

export const SESSION_ACTION_CONTRACT = 'reed-session-change-v2';
// A swap is for the exercise in front of them; one more exercise can wait until they get to it.
const SWAP_MINUTES = 5;
const ADD_MINUTES = 120;

/** A change Reed wants to propose to the workout in progress, checked, or why it can't be. `drafts` are the exercises he made in the same turn. */
export async function prepareSessionAction(
  ctx: MutationCtx,
  profileId: Id<'profiles'>,
  raw: unknown,
  user: Doc<'reedMessages'>,
  assistant: Doc<'reedMessages'>,
  drafts: readonly OwnExercise[] = [],
) {
  const refuse = (error: string) => ({ ok: false as const, error });
  if (!isReplyTo(user, assistant, profileId)) return refuse('A workout can only be changed in reply to the person.');
  const parsed = workoutChangeSchema.safeParse(raw);
  if (!parsed.success) return refuse(`The change is not filled in right: ${parsed.error.issues.map(({ message, path }) => `${path.join('.')} ${message}`).join('; ')}.`);
  const input = parsed.data;
  const session = await activeSession(ctx, profileId);
  if (!session) return refuse('They have no workout in progress.');
  try {
    const added = await prescribe(ctx, profileId, input, drafts);
    if (input.operation === 'add') return { ok: true as const, added, exercise: null, rationale: input.rationale, session };
    const exerciseId = ctx.db.normalizeId('liveSessionExercises', input.sessionExerciseId ?? '');
    const exercise = exerciseId ? await ctx.db.get(exerciseId) : null;
    if (!exercise || exercise.sessionId !== session._id) return refuse('That exercise is not in their workout. Take sessionExerciseId from workout_options.');
    if (added.exerciseCatalogId === exercise.exerciseCatalogId) return refuse('That is the exercise they already have.');
    const unsafe = await swapSafetyReason(ctx, session, exercise);
    if (unsafe) return refuse(`${exercise.exerciseName} ${unsafe === 'exercise_has_logged_sets' ? 'already has sets logged' : 'has a timer running'}, so it can't be swapped. Add the other one instead.`);
    return { ok: true as const, added, exercise, rationale: input.rationale, session };
  } catch (error) {
    return refuse(problemOf(error));
  }
}

export async function saveSessionAction(
  ctx: MutationCtx,
  profileId: Id<'profiles'>,
  sourceMessageId: Id<'reedMessages'>,
  { added, exercise, rationale, session }: Extract<Awaited<ReturnType<typeof prepareSessionAction>>, { ok: true }>,
) {
  const existing = await ctx.db
    .query('reedSessionActions')
    .withIndex('by_source_message', (q) => q.eq('sourceMessageId', sourceMessageId))
    .unique();
  if (existing) return existing._id;
  if (!added.exerciseCatalogId) throw new ConvexError('This exercise was never saved.');
  const now = Date.now();
  return ctx.db.insert('reedSessionActions', {
    profileId,
    sessionId: session._id,
    sourceMessageId,
    operation: exercise ? 'swap' : 'add',
    ...(exercise ? { sessionExerciseId: exercise._id, previousCatalogId: exercise.exerciseCatalogId } : {}),
    replacementCatalogId: added.exerciseCatalogId,
    expectedRevision: session.structureRevision ?? 0,
    targets: added.targets,
    ...(added.note ? { note: added.note } : {}),
    rationale,
    modelContractVersion: SESSION_ACTION_CONTRACT,
    status: 'pending',
    createdAt: now,
    expiresAt: now + (exercise ? SWAP_MINUTES : ADD_MINUTES) * 60_000,
  });
}

async function invalidReason(ctx: QueryCtx | MutationCtx, action: Doc<'reedSessionActions'>) {
  if (Date.now() >= action.expiresAt) return 'expired';
  const session = await activeSession(ctx, action.profileId);
  if (!session || session._id !== action.sessionId) return 'session_ended_or_replaced';
  if (action.operation === 'swap') {
    if ((session.structureRevision ?? 0) !== action.expectedRevision) return 'session_changed';
    const exercise = action.sessionExerciseId ? await ctx.db.get(action.sessionExerciseId) : null;
    if (!exercise || exercise.exerciseCatalogId !== action.previousCatalogId) return 'exercise_changed';
    const unsafe = await swapSafetyReason(ctx, session, exercise);
    if (unsafe) return unsafe;
  }
  try {
    await validatePlannedExercises(ctx, action.profileId, [
      { exerciseCatalogId: action.replacementCatalogId, targets: action.targets },
    ]);
  } catch {
    return 'replacement_unavailable';
  }
  return null;
}
const resultValidator = v.object({
  status: actionStatusValidator,
  sessionId: v.id('liveSessions'),
  sessionExerciseId: v.union(v.id('liveSessionExercises'), v.null()),
  reason: v.union(v.string(), v.null()),
});
function result(
  action: Doc<'reedSessionActions'>,
  status = action.status,
  reason: string | null = action.invalidReason ?? null,
) {
  return {
    status,
    sessionId: action.sessionId,
    sessionExerciseId: action.sessionExerciseId ?? null,
    reason,
  };
}
export const confirmSessionAction = mutation({
  args: { actionId: v.id('reedSessionActions') },
  returns: resultValidator,
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const action = await ctx.db.get(args.actionId);
    if (!action || action.profileId !== profile._id) throw new ConvexError('Action not found.');
    if (action.status !== 'pending') return result(action);
    const reason = await invalidReason(ctx, action);
    if (reason) {
      const status = reason === 'expired' ? ('expired' as const) : ('rejected' as const);
      await ctx.db.patch(action._id, { status, invalidReason: reason, resolvedAt: Date.now() });
      return result(action, status, reason);
    }
    const session = await ctx.db.get(action.sessionId);
    if (!session) throw new ConvexError('Session changed.');
    const [added] = await validatePlannedExercises(ctx, profile._id, [
      { exerciseCatalogId: action.replacementCatalogId, targets: action.targets },
    ]);
    const revision = session.structureRevision ?? 0;
    const snapshots = action.operation === 'add'
      ? { after: await addExercise(ctx, session, action) }
      : await swapExercise(ctx, session, action, added);
    const now = Date.now();
    const sessionExerciseId = snapshots.after.sessionExerciseId;
    await ctx.db.patch(action._id, {
      status: 'applied',
      sessionExerciseId,
      resolvedAt: now,
      audit: {
        confirmedAt: now,
        applyingProfileId: profile._id,
        actualRevision: revision,
        resultingRevision: (await ctx.db.get(session._id))?.structureRevision ?? revision,
        ...snapshots,
      },
    });
    return { ...result(action, 'applied'), sessionExerciseId };
  },
});

async function swapExercise(ctx: MutationCtx, session: Doc<'liveSessions'>, action: Doc<'reedSessionActions'>, added: Awaited<ReturnType<typeof validatePlannedExercises>>[number]) {
  const exercise = action.sessionExerciseId ? await ctx.db.get(action.sessionExerciseId) : null;
  if (!exercise) throw new ConvexError('Session changed.');
  return await applyUnloggedSwap(ctx, session, exercise, added, action);
}

async function addExercise(ctx: MutationCtx, session: Doc<'liveSessions'>, { note, profileId, replacementCatalogId, targets }: Doc<'reedSessionActions'>) {
  const earlier = await ctx.db
    .query('liveSessionExercises')
    .withIndex('by_session_id_and_position', (q) => q.eq('sessionId', session._id))
    .collect();
  const id = await insertSessionExercise({
    addedAt: Date.now(),
    ctx,
    exerciseCatalogId: replacementCatalogId,
    note,
    position: earlier.length,
    profileId,
    sessionId: session._id,
    targetDefaults: targets,
  });
  await openAddedExercise(ctx, session as ActiveSession, earlier, id);
  return snapshotOf((await ctx.db.get(id))!);
}

export const rejectSessionAction = mutation({
  args: { actionId: v.id('reedSessionActions') },
  returns: resultValidator,
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const action = await ctx.db.get(args.actionId);
    if (!action || action.profileId !== profile._id) throw new ConvexError('Action not found.');
    if (action.status !== 'pending') return result(action);
    const expired = Date.now() >= action.expiresAt;
    const status = expired ? ('expired' as const) : ('rejected' as const);
    const reason = expired ? 'expired' : 'user_rejected';
    await ctx.db.patch(action._id, { status, invalidReason: reason, resolvedAt: Date.now() });
    return result(action, status, reason);
  },
});
export const getSessionAction = query({
  args: { actionId: v.id('reedSessionActions') },
  returns: v.union(
    v.null(),
    v.object({
      ...sessionActionFields,
      _id: v.id('reedSessionActions'),
      _creationTime: v.number(),
      previousExerciseName: v.union(v.string(), v.null()),
      replacementExerciseName: v.string(),
      canConfirm: v.boolean(),
      unavailableReason: v.union(v.string(), v.null()),
    }),
  ),
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const action = await ctx.db.get(args.actionId);
    if (!action || action.profileId !== profile._id) return null;
    const previous = action.previousCatalogId ? await ctx.db.get(action.previousCatalogId) : null;
    const replacement = await ctx.db.get(action.replacementCatalogId);
    const reason =
      action.status === 'pending'
        ? await invalidReason(ctx, action)
        : (action.invalidReason ?? null);
    return {
      ...action,
      status:
        reason === 'expired' && action.status === 'pending' ? ('expired' as const) : action.status,
      previousExerciseName: action.operation === 'add'
        ? null
        : (action.audit?.before?.exerciseName ?? previous?.name ?? 'Unavailable exercise'),
      replacementExerciseName:
        action.audit?.after.exerciseName ?? replacement?.name ?? 'Unavailable exercise',
      canConfirm: action.status === 'pending' && !reason,
      unavailableReason: reason,
    };
  },
});
/** The workout in progress, for Reed to change. */
export const loadSessionActionContext = internalQuery({
  args: { profileId: v.id('profiles') },
  handler: async (ctx, args) => {
    const session = await activeSession(ctx, args.profileId);
    if (!session) return null;
    const exercises = await ctx.db
      .query('liveSessionExercises')
      .withIndex('by_session_id_and_position', (q) => q.eq('sessionId', session._id))
      .take(100);
    return {
      exercises: await Promise.all(exercises.map(async (exercise) => {
        const unsafe = await swapSafetyReason(ctx, session, exercise);
        return {
          sessionExerciseId: exercise._id,
          name: exercise.exerciseName,
          ...(exercise._id === session.activeSessionExerciseId ? { open: true } : {}),
          ...(unsafe ? { cannotSwap: unsafe === 'exercise_has_logged_sets' ? 'has sets logged' : 'has a timer running' } : {}),
        };
      })),
    };
  },
});
