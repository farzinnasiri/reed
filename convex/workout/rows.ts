import { ConvexError } from 'convex/values';
import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { closeChapterForSession } from '../reedChapters';
import { deleteSessionPhoto } from '../sessionPhotos';
import { resolveCatalogRecipeKey } from '../../domains/workout/recipes';
import { patchSessionStructure } from './structure';

/** A workout's rows: finding them for their owner, adding to them and deleting them. */
export type ActiveSession = Doc<'liveSessions'> & { status: 'active' };
export type SessionExerciseWithRecipe = Doc<'liveSessionExercises'> & {
  recipeKey: NonNullable<Doc<'liveSessionExercises'>['recipeKey']>;
};

export async function getActiveSession(ctx: QueryCtx | MutationCtx, profileId: Id<'profiles'>) {
  return (await ctx.db
    .query('liveSessions')
    .withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId).eq('status', 'active'))
    .unique()) as ActiveSession | null;
}

export async function requireActiveSession(ctx: MutationCtx | QueryCtx, profileId: Id<'profiles'>) {
  const session = await getActiveSession(ctx, profileId);

  if (!session) {
    throw new ConvexError('Start a session before using the workout logger.');
  }

  return session;
}

export async function getOrCreateActiveSession(ctx: MutationCtx, profileId: Id<'profiles'>, at: number) {
  const existing = await getActiveSession(ctx, profileId);

  if (existing) {
    return existing;
  }

  const sessionId = await ctx.db.insert('liveSessions', {
    activeProcess: null,
    profileId,
    startedAt: at,
    status: 'active',
  });
  await closeChapterForSession(ctx, profileId, sessionId, Date.now(), 'session_started');
  const session = await ctx.db.get(sessionId);

  if (!session || session.status !== 'active') {
    throw new ConvexError('Could not create a session.');
  }

  return session as ActiveSession;
}

export async function insertSessionExercise({
  addedAt,
  clientId,
  ctx,
  exerciseCatalogId,
  note,
  position,
  profileId,
  sessionId,
  targetDefaults,
}: {
  addedAt: number;
  clientId?: string;
  ctx: MutationCtx;
  exerciseCatalogId: Id<'exerciseCatalog'>;
  position: number;
  profileId: Id<'profiles'>;
  sessionId: Id<'liveSessions'>;
} & Pick<Doc<'liveSessionExercises'>, 'note' | 'targetDefaults'>) {
  const catalogExercise = await ctx.db.get(exerciseCatalogId);

  if (!catalogExercise || (catalogExercise.ownerId && catalogExercise.ownerId !== profileId)) {
    throw new ConvexError('This exercise is not available in the live session flow yet.');
  }

  const resolvedRecipeKey = resolveCatalogRecipeKey({
    exerciseClass: catalogExercise.exerciseClass,
    isCardio: catalogExercise.isCardio,
    isHold: catalogExercise.isHold,
    laterality: catalogExercise.laterality,
    rawMetricRecipe: catalogExercise.rawMetricRecipe,
    recipeKey: catalogExercise.recipeKey,
    supportsLiveTracking: catalogExercise.supportsLiveTracking,
  });

  if (!resolvedRecipeKey) {
    throw new ConvexError('This exercise is not available in the live session flow yet.');
  }

  const id = await ctx.db.insert('liveSessionExercises', {
    addedAt,
    clientId,
    countUnit: catalogExercise.countUnit,
    defaultSummaryFormat: catalogExercise.defaultSummaryFormat,
    exerciseCatalogId: catalogExercise._id,
    exerciseClass: catalogExercise.exerciseClass,
    exerciseName: catalogExercise.name,
    modifierCapabilities: catalogExercise.modifierCapabilities,
    note,
    position,
    profileId,
    recipeKey: resolvedRecipeKey,
    sessionId,
    targetDefaults,
  });
  await closeChapterForSession(ctx, profileId, sessionId, Date.now(), 'session_started');
  const session = await ctx.db.get(sessionId);
  if (session) await patchSessionStructure(ctx, session, {});
  return id;
}

/** A new exercise is next when nothing is open, or when the one that is open is the last and already has sets. */
export async function openAddedExercise(
  ctx: MutationCtx,
  session: ActiveSession,
  earlier: Doc<'liveSessionExercises'>[],
  addedId: Id<'liveSessionExercises'>,
) {
  const openId = session.activeSessionExerciseId;
  if (openId) {
    if (session.activeProcess || earlier.at(-1)?._id !== openId) return;
    const logged = await ctx.db
      .query('activityLogs')
      .withIndex('by_session_exercise_id_and_set_number', q => q.eq('sessionExerciseId', openId))
      .first();
    if (!logged) return;
  }
  await patchSessionStructure(ctx, session, { activeSessionExerciseId: addedId });
}

/** A set logged in one of this person's workouts, in progress or finished. `ref` is the row's id, or the one the phone gave it. */
export async function requireSessionSet(ctx: MutationCtx, profileId: Id<'profiles'>, ref: string) {
  const id = ctx.db.normalizeId('activityLogs', ref);
  const setLog = id ? await ctx.db.get(id) : await ctx.db
    .query('activityLogs')
    .withIndex('by_profile_id_and_client_id', q => q.eq('profileId', profileId).eq('clientId', ref))
    .first();
  const session = setLog?.sessionId ? await ctx.db.get(setLog.sessionId) : null;
  if (!setLog?.sessionExerciseId || !session || session.profileId !== profileId) {
    throw new ConvexError('That set is not part of this session.');
  }
  return { session, sessionExercise: await requireSessionExercise(ctx, session, setLog.sessionExerciseId), setLog };
}

/** One of the session's exercises. `ref` is the row's id, or the one the phone gave it. */
export async function requireSessionExercise(ctx: MutationCtx, session: Doc<'liveSessions'>, ref: string) {
  const id = ctx.db.normalizeId('liveSessionExercises', ref);
  const sessionExercise = id ? await ctx.db.get(id) : await ctx.db
    .query('liveSessionExercises')
    .withIndex('by_profile_id_and_client_id', q => q.eq('profileId', session.profileId).eq('clientId', ref))
    .first();

  if (!sessionExercise || sessionExercise.profileId !== session.profileId || sessionExercise.sessionId !== session._id) {
    throw new ConvexError('That exercise is not part of the current session.');
  }

  if (!sessionExercise.recipeKey) {
    throw new ConvexError('This exercise does not support live logging yet.');
  }

  return sessionExercise as SessionExerciseWithRecipe;
}

export async function deleteSessionRows(ctx: MutationCtx, session: Doc<'liveSessions'>) {
  const [logs, exercises] = await Promise.all([
    ctx.db.query('activityLogs').withIndex('by_session_id_and_set_number', q => q.eq('sessionId', session._id)).take(2001),
    ctx.db.query('liveSessionExercises').withIndex('by_session_id_and_position', q => q.eq('sessionId', session._id)).take(201),
  ]);
  if (logs.length > 2000 || exercises.length > 200) throw new ConvexError('This session is too large to delete here.');
  for (const log of logs) await ctx.db.delete(log._id);
  for (const exercise of exercises) await ctx.db.delete(exercise._id);
  await deleteSessionPhoto(ctx, session._id);
  await ctx.db.delete(session._id);
}

export async function discardActiveSession(ctx: MutationCtx, profileId: Id<'profiles'>, session: ActiveSession) {
  await closeChapterForSession(ctx, profileId, session._id, Date.now(), 'session_ended');
  await deleteSessionRows(ctx, session);
  const plan = session.sourcePlannedSessionId ? await ctx.db.get(session.sourcePlannedSessionId) : null;
  if (plan?.liveSessionId === session._id) {
    // Dismissing the plan is a separate action.
    await ctx.db.patch(plan._id, { liveSessionId: undefined, status: 'ready', updatedAt: Date.now() });
  }
}

/** The training picture and the profile's text are read from logged work, so a change to it refreshes them. */
export async function refreshAfterHistoryChange(ctx: MutationCtx, profileId: Id<'profiles'>) {
  await ctx.scheduler.runAfter(0, internal.reedJourney.rebuildLatest, { profileId, trigger: 'session_ended' });
  await ctx.scheduler.runAfter(0, internal.profileInsight.markStale, { profileId, reason: 'session_ended' });
}

/** Session thumbnails and movement guides preserve the original illustration's white canvas. */
export async function resolveExerciseImageUrls(ctx: QueryCtx, catalogRows: (Doc<'exerciseCatalog'> | null)[]) {
  const unique = new Map(catalogRows.filter((row): row is Doc<'exerciseCatalog'> => row !== null).map(row => [row._id, row]));
  return new Map(await Promise.all([...unique.values()].map(async row => [
    row._id,
    row.imageStorageId ? await ctx.storage.getUrl(row.imageStorageId) : null,
  ] as const)));
}
