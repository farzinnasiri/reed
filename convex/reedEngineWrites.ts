import { v } from 'convex/values';
import { noteKind, turnEffectsValidator, type NoteKind, type TurnEffects } from './reedEngineValues';
import { internal } from './_generated/api';
import { internalMutation, internalQuery, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { requireViewerProfile } from './profiles';
import { insertBackgroundMessage } from './reed';
import { prepareChatPlan, saveChatPlan } from './plannedSessions';
import { prepareSessionAction, saveSessionAction } from './reedSessionActions';
import { saveReconciliation } from './reedCoachingMemory';
import { beliefAsNote, beliefKey, confirmOrEditByPerson, expireShortLivedBeliefs, mergeBeliefs, removeByPerson, retireBeliefByKey, writeBelief } from './beliefs';
import { insertActivityEvidence } from './evidence';
import { insertProbeForReply } from './reedProbes';
import { insertProposedCommitmentForReply } from './commitments';
import { applyReflectionJourneys } from './journeys';
import { applyReflectionSummary } from './personModels';
import { loadPersonModel } from './memoryConsolidation';
import { localDayNumber, normalizeTimeZone } from './localCalendar';
import { loadProfileTimeZone } from './profileTimeZone';
import { EXPIRY_GRACE_MS, JOB_BUDGET_MS } from './reedEngineBudget';
import { evalMetaValidator } from './reedEvalFlagValues';

// Everything the engine may change. A turn records what it wants (notes, a proposal, a job, a
// bodyweight reading); those effects are applied here, in the same mutation that saves the
// message, so a turn that fails or is replaced changes nothing. Proposals (plans, swaps) still
// need the person's tap before anything real happens.

const MAX_ACTIVE_NOTES = 150;
const MAX_OPEN_JOBS = 3;
const MAX_ACTIVITIES_PER_TURN = 5;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

type TurnRefs = { profileId: Id<'profiles'>; threadId: Id<'reedThreads'>; user: Doc<'reedMessages'> | null; assistant: Doc<'reedMessages'> | null };

/**
 * Applies what a turn recorded. Returns the card for a saved proposal, or why it could not be
 * saved, so the reply never claims a plan that doesn't exist.
 */
export async function applyTurnEffects(ctx: MutationCtx, refs: TurnRefs, effects: TurnEffects) {
  for (const note of effects.notes.slice(0, 40)) await writeBelief(ctx, refs.profileId, note, 'turn');
  for (const item of effects.retire.slice(0, 20)) await retireBeliefByKey(ctx, refs.profileId, item.key, item.reason, 'turn', item.past ?? false);
  if (effects.bodyweight) await recordBodyweight(ctx, refs.profileId, effects.bodyweight);
  const evidenceIds: Array<Id<'evidence'>> = [];
  for (const activity of (effects.activities ?? []).slice(0, MAX_ACTIVITIES_PER_TURN)) {
    const id = await insertActivityEvidence(ctx, refs.profileId, activity, { sourceMessageId: refs.user?._id, now: Date.now() });
    if (id) evidenceIds.push(id);
  }
  // A probe is a card on the reply that asks; with no reply there is nothing to answer it on.
  const probeId = effects.probe && refs.assistant ? await insertProbeForReply(ctx, refs.profileId, effects.probe, { sourceMessageId: refs.assistant._id, now: Date.now() }) : null;
  // Likewise a proposed commitment: the card on the reply is where they say yes.
  const commitmentId = effects.commitment && refs.assistant ? await insertProposedCommitmentForReply(ctx, refs.profileId, effects.commitment, { now: Date.now() }) : null;

  let widget: { kind: 'plan'; plannedSessionId: string } | { kind: 'session_change'; actionId: string } | undefined;
  let proposalError: string | undefined = effects.commitment && refs.assistant && !commitmentId ? 'The commitment could not be saved.' : undefined;
  if ((effects.plan || effects.workoutSwap) && (!refs.user || !refs.assistant)) proposalError = 'Proposals need a message to answer.';
  else if (effects.plan) {
    const prepared = await prepareChatPlan(ctx, refs.profileId, effects.plan, refs.user!, refs.assistant!);
    if (prepared) widget = { kind: 'plan', plannedSessionId: await saveChatPlan(ctx, refs.profileId, refs.assistant!._id, prepared) };
    else proposalError = 'The plan stopped being valid before it could be saved.';
  } else if (effects.workoutSwap) {
    const prepared = await prepareSessionAction(ctx, refs.profileId, effects.workoutSwap, refs.user!, refs.assistant!);
    if (prepared) widget = { kind: 'session_change', actionId: await saveSessionAction(ctx, refs.profileId, refs.assistant!._id, prepared) };
    else proposalError = 'The swap stopped being valid before it could be saved.';
  }

  for (const job of effects.jobs.slice(0, 1)) await startJob(ctx, refs.profileId, refs.threadId, job);
  return { widget, proposalError, evidenceIds, probeId, commitmentId };
}

async function recordBodyweight(ctx: MutationCtx, profileId: Id<'profiles'>, reading: { kg: number; on?: string }) {
  if (!(reading.kg >= 25 && reading.kg <= 350)) return;
  const zone = normalizeTimeZone(await loadProfileTimeZone(ctx, profileId));
  const now = Date.now();
  // A past day is recorded at local noon of that day; today at the moment it was given.
  const observedAt = reading.on && DAY_PATTERN.test(reading.on) && localDayNumber(now, zone) !== dayNumber(reading.on)
    ? Math.min(now, Date.parse(`${reading.on}T12:00:00Z`))
    : now;
  await ctx.db.insert('bodyMeasurements', { profileId, metricKey: 'body_weight', observedAt, source: 'reed', unit: 'kg', value: Math.round(reading.kg * 10) / 10 });
  await ctx.scheduler.runAfter(0, internal.reedJourney.rebuildLatest, { profileId, trigger: 'body_metrics_updated' });
}

const dayNumber = (day: string) => Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000);

async function openJobs(ctx: QueryCtx | MutationCtx, profileId: Id<'profiles'>) {
  return [
    ...await ctx.db.query('reedEngineJobs').withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId).eq('status', 'queued')).take(MAX_OPEN_JOBS),
    ...await ctx.db.query('reedEngineJobs').withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId).eq('status', 'running')).take(MAX_OPEN_JOBS),
  ].length;
}

async function startJob(ctx: MutationCtx, profileId: Id<'profiles'>, threadId: Id<'reedThreads'>, job: { kind: 'analysis' | 'research'; title: string; brief: string }) {
  if (await openJobs(ctx, profileId) >= MAX_OPEN_JOBS) return null;
  const now = Date.now();
  const jobId = await ctx.db.insert('reedEngineJobs', { profileId, threadId, kind: job.kind, title: job.title.slice(0, 80), brief: job.brief.slice(0, 1500), status: 'queued', createdAt: now, updatedAt: now });
  await ctx.scheduler.runAfter(0, internal.reedEngine.runJob, { jobId });
  return jobId;
}

const checkResult = v.union(v.object({ ok: v.literal(true), summary: v.string() }), v.object({ ok: v.literal(false), error: v.string() }));

/** Validates a plan for the reply being written, without saving it. */
export const checkPlan = internalMutation({
  args: { profileId: v.id('profiles'), assistantMessageId: v.id('reedMessages'), userMessageId: v.id('reedMessages'), plan: v.any() },
  returns: checkResult,
  handler: async (ctx, args) => {
    const [assistant, user] = await Promise.all([ctx.db.get(args.assistantMessageId), ctx.db.get(args.userMessageId)]);
    if (!assistant || !user || assistant.profileId !== args.profileId) return { ok: false as const, error: 'This conversation turn is gone.' };
    const prepared = await prepareChatPlan(ctx, args.profileId, args.plan, user, assistant);
    if (!prepared) {
      return {
        ok: false as const,
        error: 'The plan did not validate. Check that they asked for a plan, every exerciseCatalogId comes from planning_options, set counts are 1-8, and a revision passes the existing plannedSessionId with its current expectedRevision. Target changes need them to have asked for different targets, and loads cannot go up.',
      };
    }
    return { ok: true as const, summary: `"${prepared.title}", ${prepared.exercises.length} exercises${prepared.existing ? ', revised' : ''}` };
  },
});

export const checkWorkoutSwap = internalMutation({
  args: { profileId: v.id('profiles'), assistantMessageId: v.id('reedMessages'), userMessageId: v.id('reedMessages'), swap: v.any() },
  returns: checkResult,
  handler: async (ctx, args) => {
    const [assistant, user] = await Promise.all([ctx.db.get(args.assistantMessageId), ctx.db.get(args.userMessageId)]);
    if (!assistant || !user || assistant.profileId !== args.profileId) return { ok: false as const, error: 'This conversation turn is gone.' };
    const prepared = await prepareSessionAction(ctx, args.profileId, args.swap, user, assistant);
    if (!prepared) {
      return { ok: false as const, error: 'The swap did not validate. Swaps are only available when enabled for this person, when they asked to swap, for an exercise not yet logged in the active workout, using ids and the revision from workout_options.' };
    }
    return { ok: true as const, summary: `${prepared.exercise.exerciseName} swap` };
  },
});

export const checkJob = internalQuery({
  args: { profileId: v.id('profiles') },
  returns: checkResult,
  handler: async (ctx, { profileId }) => {
    const open = await openJobs(ctx, profileId);
    return open >= MAX_OPEN_JOBS
      ? { ok: false as const, error: `Already working on ${open} things for them. Finish those first.` }
      : { ok: true as const, summary: 'room for a job' };
  },
});

/** Claims a queued job for one run, with a lease. A second run of the same job gets null. */
export const claimJob = internalMutation({
  args: { jobId: v.id('reedEngineJobs') },
  handler: async (ctx, { jobId }) => {
    const job = await ctx.db.get(jobId);
    if (!job || job.status !== 'queued') return null;
    const now = Date.now();
    const leaseUntil = now + JOB_BUDGET_MS + EXPIRY_GRACE_MS;
    await ctx.db.patch(jobId, { status: 'running', leaseUntil, updatedAt: now });
    await ctx.scheduler.runAt(leaseUntil, internal.reedEngineWrites.expireJob, { jobId });
    return { ...job, status: 'running' as const, leaseUntil };
  },
});

/** Posts the job's result and applies its effects in one step. */
export const completeJob = internalMutation({
  args: {
    jobId: v.id('reedEngineJobs'),
    content: v.string(),
    widget: v.optional(v.any()),
    ui: v.optional(v.any()),
    effects: turnEffectsValidator,
    evalMeta: v.optional(evalMetaValidator),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job || job.status !== 'running') return null;
    await applyTurnEffects(ctx, { profileId: job.profileId, threadId: job.threadId, user: null, assistant: null }, { ...args.effects, plan: undefined, workoutSwap: undefined, jobs: [], activities: undefined, probe: undefined, commitment: undefined });
    const message = await insertBackgroundMessage(ctx, {
      profileId: job.profileId,
      content: args.content,
      createdAt: Date.now(),
      clientNonce: `job:${args.jobId}`,
      ...(args.widget ? { widget: args.widget } : {}),
      ...(args.ui ? { ui: args.ui } : {}),
      ...(args.evalMeta ? { evalMeta: args.evalMeta } : {}),
    });
    await ctx.db.patch(args.jobId, { status: 'done', resultMessageId: message.messageId, leaseUntil: undefined, updatedAt: Date.now() });
    return null;
  },
});

/** A job that failed, or whose run died: tell the person instead of going quiet. */
export const failJob = internalMutation({
  args: { jobId: v.id('reedEngineJobs'), error: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await failOpenJob(ctx, args.jobId, args.error);
    return null;
  },
});

export const expireJob = internalMutation({
  args: { jobId: v.id('reedEngineJobs') },
  returns: v.null(),
  handler: async (ctx, { jobId }) => {
    const job = await ctx.db.get(jobId);
    if (!job || job.status !== 'running' || (job.leaseUntil ?? 0) > Date.now()) return null;
    await failOpenJob(ctx, jobId, 'The run did not finish before its lease ran out.');
    return null;
  },
});

async function failOpenJob(ctx: MutationCtx, jobId: Id<'reedEngineJobs'>, error: string) {
  const job = await ctx.db.get(jobId);
  if (!job || (job.status !== 'running' && job.status !== 'queued')) return;
  await ctx.db.patch(jobId, { status: 'failed', error: error.slice(0, 500), leaseUntil: undefined, updatedAt: Date.now() });
  await insertBackgroundMessage(ctx, {
    profileId: job.profileId,
    content: `I tried to dig into "${job.title}" and hit a problem on my side. Ask me again and I'll have another go.`,
    createdAt: Date.now(),
    clientNonce: `job:${jobId}:failed`,
  });
}

/** Notes from background work that has no message of its own (outreach that stayed quiet). */
export const applyQuietEffects = internalMutation({
  args: { profileId: v.id('profiles'), effects: turnEffectsValidator },
  returns: v.null(),
  handler: async (ctx, { profileId, effects }) => {
    for (const note of effects.notes.slice(0, 40)) await writeBelief(ctx, profileId, note, 'turn');
    for (const item of effects.retire.slice(0, 20)) await retireBeliefByKey(ctx, profileId, item.key, item.reason, 'turn', item.past ?? false);
    return null;
  },
});

/** Applies a background reflection: new mental model revision, journeys, and Reed's own notes. */
export const saveReflection = internalMutation({
  args: {
    profileId: v.id('profiles'),
    mentalModel: v.union(v.string(), v.null()),
    modelName: v.string(),
    modelProvider: v.string(),
    promptHash: v.string(),
    sourceFingerprint: v.string(),
    sourceThroughAt: v.number(),
    journeys: v.union(v.null(), v.array(v.object({ key: v.string(), title: v.string(), status: v.union(v.literal('active'), v.literal('background'), v.literal('dormant'), v.literal('archived')), strength: v.number(), confidence: v.number(), summary: v.string() }))),
    notesToSave: v.array(v.object({ key: v.string(), kind: noteKind, text: v.string(), evidence: v.string(), confidence: v.number() })),
    notesToRetire: v.array(v.object({ key: v.string(), reason: v.string() })),
    notesToMakePast: v.optional(v.array(v.object({ key: v.string(), reason: v.string() }))),
    merges: v.optional(v.array(v.object({ keep: v.string(), drop: v.array(v.string()), text: v.string() }))),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await expireShortLivedBeliefs(ctx, args.profileId);
    const journeys = args.journeys?.map(({ key, ...journey }) => ({ ...journey, slug: beliefKey(key) || 'journey' })) ?? null;
    const accepted = await saveReconciliation(ctx, {
      completedAt: Date.now(),
      mentalModel: args.mentalModel,
      modelName: args.modelName,
      modelProvider: args.modelProvider,
      profileId: args.profileId,
      promptHash: args.promptHash,
      sourceFingerprint: args.sourceFingerprint,
      sourceThroughAt: args.sourceThroughAt,
      journeys,
    });
    // The legacy tables keep the reflection's history; the picture and journeys Reed reads now
    // live in personModels and journeys.
    if (accepted) {
      if (args.mentalModel !== null) await applyReflectionSummary(ctx, args.profileId, args.mentalModel, Date.now());
      if (journeys) await applyReflectionJourneys(ctx, args.profileId, journeys, args.sourceThroughAt);
    }
    for (const note of args.notesToSave.slice(0, 12)) await writeBelief(ctx, args.profileId, { ...note, source: 'inferred' }, 'reflection');
    for (const note of args.notesToRetire.slice(0, 12)) await retireBeliefByKey(ctx, args.profileId, note.key, note.reason, 'reflection');
    for (const note of (args.notesToMakePast ?? []).slice(0, 12)) await retireBeliefByKey(ctx, args.profileId, note.key, note.reason, 'reflection', true);
    for (const merge of (args.merges ?? []).slice(0, 6)) await mergeBeliefs(ctx, args.profileId, merge);
    return null;
  },
});

// What Reed knows, as the person sees it in Settings. They can correct a note or remove it;
// anything new goes to Reed the same way everything else does, through the chat.

const KIND_ORDER: NoteKind[] = ['coaching_style', 'health', 'commitment', 'preference', 'fact', 'observation'];

export const whatReedKnows = query({
  args: {},
  handler: async ctx => {
    const profile = await requireViewerProfile(ctx);
    type Shown = { key: string; kind: NoteKind; text: string; origin: 'you' | 'reed' | 'told'; dueOn: string | null; until: string | null; asOf: string | null; updatedAt: number };
    const show = (note: { key: string; kind: NoteKind; text: string; editedByPerson?: boolean; source: string; dueOn?: string; until?: string; asOf?: string; updatedAt: number }): Shown => ({
      key: note.key,
      kind: note.kind,
      text: note.text,
      origin: note.editedByPerson ? 'you' : note.source === 'inferred' ? 'reed' : 'told',
      dueOn: note.dueOn ?? null,
      until: note.until ?? null,
      asOf: note.asOf ?? null,
      updatedAt: note.updatedAt,
    });
    const order = (rows: Shown[]) => rows.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || b.updatedAt - a.updatedAt);
    const model = await loadPersonModel(ctx, profile._id);
    if (model) {
      const [current, past] = await Promise.all([
        ctx.db.query('beliefs').withIndex('by_profile_id_and_status', q => q.eq('profileId', profile._id).eq('status', 'active')).take(MAX_ACTIVE_NOTES),
        ctx.db.query('beliefs').withIndex('by_profile_id_and_status', q => q.eq('profileId', profile._id).eq('status', 'past')).take(100),
      ]);
      return {
        picture: model.summary.trim() ? { text: model.summary, updatedAt: model.updatedAt } : null,
        current: order(current.map(beliefAsNote).map(show)),
        past: past.map(beliefAsNote).map(show).sort((a, b) => b.updatedAt - a.updatedAt),
      };
    }
    const [current, past, picture] = await Promise.all([
      ctx.db.query('reedMemoryNotes').withIndex('by_profile_id_and_status', q => q.eq('profileId', profile._id).eq('status', 'active')).take(MAX_ACTIVE_NOTES),
      ctx.db.query('reedMemoryNotes').withIndex('by_profile_id_and_status', q => q.eq('profileId', profile._id).eq('status', 'past')).take(100),
      ctx.db.query('reedCoachMentalModels').withIndex('by_profile_id_and_updated_at', q => q.eq('profileId', profile._id)).order('desc').first(),
    ]);
    return {
      picture: picture ? { text: picture.content, updatedAt: picture.updatedAt } : null,
      current: order(current.map(show)),
      past: past.map(show).sort((a, b) => b.updatedAt - a.updatedAt),
    };
  },
});

export const editMyNote = mutation({
  args: { key: v.string(), text: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    await confirmOrEditByPerson(ctx, profile._id, args.key, args.text);
    return null;
  },
});

export const removeMyNote = mutation({
  args: { key: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    // Removing it from the note isn't enough; it also leaves Reed's picture and journal.
    await removeByPerson(ctx, profile._id, args.key);
    return null;
  },
});

export const getJob = internalQuery({
  args: { jobId: v.id('reedEngineJobs') },
  handler: async (ctx, { jobId }) => await ctx.db.get(jobId),
});

export type JobId = Id<'reedEngineJobs'>;
