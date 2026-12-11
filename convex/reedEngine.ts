"use node";

import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { internalAction, type ActionCtx } from './_generated/server';
import type { DataRequest } from './reedEngineData';
import type { OwnExercise } from '../domains/workout/own-exercises';
import { JOB_BUDGET_MS, THINKING_REPLY_BUDGET_MS, replySurface } from './reedEngineBudget';
import { toEvalMeta } from './reedEvalFlagValues';
import {
  createTracer,
  describeImage,
  lookAgain,
  photoLine,
  engineModelRoles,
  thinkingModelRoles,
  withSessionAffinity,
  providerForModel,
  runBackgroundJob,
  runCoachTurn,
  runOutreachTurn,
  renderTheirMessages,
  type CoachModels,
  type EnginePorts,
  type EngineTracer,
  type PersonMemory,
  type QuestionDraft,
  type TurnContext,
  type TurnEffects,
  type TurnPort,
  type TurnResult,
} from '../reed-engine';

// Convex side of the Reed engine: loads what the engine needs, gives it ports scoped to one
// person, and saves what comes back. The engine itself lives in /reed-engine and knows nothing
// about Convex.

type TurnRefs = { assistantMessageId: Id<'reedMessages'>; userMessageId: Id<'reedMessages'>; threadId: Id<'reedThreads'> };

export function buildPorts(ctx: ActionCtx, profileId: Id<'profiles'>, now: number, turn: TurnRefs | null): EnginePorts {
  const data = (request: DataRequest) => runData(ctx, { profileId, now }, request);
  return {
    data: {
      summarize: range => data({ tool: 'summarize', range }),
      listSessions: args => data({ tool: 'listSessions', ...args }),
      getSession: sessionId => data({ tool: 'getSession', sessionId }),
      listSets: args => data({ tool: 'listSets', ...args }),
      analyze: args => data({ tool: 'analyze', ...args }),
      exerciseHistory: args => data({ tool: 'exerciseHistory', ...args }),
      bodyweight: range => data({ tool: 'bodyweight', range }),
      goals: status => data({ tool: 'goals', status }),
      searchExercises: (query, limit) => data({ tool: 'searchExercises', query, limit }),
      planningOptions: () => ctx.runQuery(internal.plannedSessions.loadPlanningContext, { profileId }),
      workoutOptions: async () => (await ctx.runQuery(internal.reedSessionActions.loadSessionActionContext, { profileId })) ?? { note: 'No workout in progress.' },
    },
    memory: {
      recall: args => ctx.runQuery(internal.reedEngineData.recall, { profileId, ...args }),
    },
    photos: {
      lookAgain: async (photoId, question) => {
        const photo = await ctx.runQuery(internal.reed.loadOwnPhoto, { profileId, attachmentId: photoId.replace(/^photo-/, '') });
        if (!photo) return 'No photo with that id.';
        const blob = await ctx.storage.get(photo.storageId);
        if (!blob) return 'That photo is no longer available.';
        const tracer = createTracer({ distinctId: profileId, properties: { surface: 'vision', job: 'look_again' } });
        try {
          return await lookAgain({ base64: Buffer.from(await blob.arrayBuffer()).toString('base64'), mediaType: photo.mediaType, question, models: engineModelRoles().vision, tracer, deadlineAt: Date.now() + 60_000 });
        } finally {
          await tracer.flush();
        }
      },
    },
    actions: {
      checkExercise: exercise => ctx.runQuery(internal.reedExercises.checkExercise, { profileId, exercise: exerciseArg(exercise) }),
      checkPlan: async (plan, exercises) => turn
        ? await ctx.runMutation(internal.reedEngineWrites.checkPlan, { profileId, assistantMessageId: turn.assistantMessageId, userMessageId: turn.userMessageId, plan, exercises: exercises.map(exerciseArg) })
        : { ok: false, error: 'Plans can only be proposed in reply to the person.' },
      checkWorkoutChange: async (change, exercises) => turn
        ? await ctx.runMutation(internal.reedEngineWrites.checkWorkoutChange, { profileId, assistantMessageId: turn.assistantMessageId, userMessageId: turn.userMessageId, change, exercises: exercises.map(exerciseArg) })
        : { ok: false, error: 'A workout can only be changed in reply to the person.' },
      checkJob: async () => turn
        ? await ctx.runQuery(internal.reedEngineWrites.checkJob, { profileId })
        : { ok: false, error: 'Background jobs can only be started from a conversation.' },
    },
  };
}

async function runData(ctx: ActionCtx, scope: { profileId: Id<'profiles'>; now: number }, request: DataRequest) {
  return await ctx.runQuery(internal.reedEngineData.runDataTool, { ...scope, request });
}

/**
 * The coach's models, Fast and Thinking, pinned to one OpenRouter session per person (an opaque
 * hash of the profile id) so their turns keep landing on the provider that holds their cached
 * prompt prefix.
 */
export function loadCoachModels(profileId: Id<'profiles'>): CoachModels {
  const roles = withSessionAffinity(engineModelRoles(), profileId);
  return { thinker: roles.thinker, analyst: roles.analyst, researcher: roles.researcher, voice: roles.voice, holding: roles.holding, thinking: withSessionAffinity(thinkingModelRoles(), profileId) };
}

/** For turns nobody is waiting on (background jobs, speaking first): the Thinking thinker, the usual voice. */
function unhurried(models: CoachModels): CoachModels {
  return models.thinking ? { ...models, thinker: models.thinking.thinker } : models;
}

export async function loadPersonMemory(ctx: ActionCtx, profileId: Id<'profiles'>, now = Date.now()): Promise<PersonMemory> {
  return await ctx.runQuery(internal.reedEngineData.loadMemory, { profileId, now });
}

/** A context for turns with no new message: background jobs and outreach. */
export async function loadQuietContext(ctx: ActionCtx, profileId: Id<'profiles'>, now: number): Promise<{ context: TurnContext; threadId: Id<'reedThreads'> | null }> {
  const person = await ctx.runQuery(internal.reedEngineData.loadPersonContext, { profileId, now });
  const memory = await loadPersonMemory(ctx, profileId, now);
  return {
    threadId: person.threadId,
    context: {
      now,
      person: { displayName: person.displayName, timeZone: person.timeZone, trainingProfile: person.trainingProfile },
      memory,
      appState: person.appState,
      timeline: person.timeline,
      reentry: person.lastMessageAt && now - person.lastMessageAt < 60 * 60 * 1000 ? 'warm' : 'cold',
      lastMessageAt: person.lastMessageAt,
      recentMessages: person.recentMessages,
      olderReactions: [],
      momentum: person.momentum,
      state: person.state,
      agreement: person.agreement,
      workoutContext: null,
      images: [],
      widgetChoices: { sessions: person.widgetChoices.sessions.map(session => ({ sessionId: session.sessionId, endedAt: session.endedAt })), presets: person.widgetChoices.presets },
    },
  };
}

const respondArgs = {
  assistantMessageId: v.id('reedMessages'),
  attempt: v.number(),
  /** The whole reply, voice included, must be done within this. */
  budgetMs: v.number(),
  clientNow: v.number(),
  clientTimeZone: v.optional(v.string()),
  priorLastMessageAt: v.union(v.number(), v.null()),
  recentTurnCount: v.number(),
  reentryState: v.union(v.literal('hot'), v.literal('warm'), v.literal('cold')),
  threadId: v.id('reedThreads'),
  userMessageId: v.id('reedMessages'),
};

type RespondArgs = {
  assistantMessageId: Id<'reedMessages'>;
  attempt: number;
  budgetMs: number;
  clientNow: number;
  clientTimeZone?: string;
  priorLastMessageAt: number | null;
  recentTurnCount: number;
  reentryState: 'hot' | 'warm' | 'cold';
  threadId: Id<'reedThreads'>;
  userMessageId: Id<'reedMessages'>;
};

/** Reed's reply to a chat message. Scheduled by `reed.sendMessage` and `reed.retryAssistantMessage`. */
export const respond = internalAction({
  args: respondArgs,
  handler: async (ctx, args) => {
    try {
      await respondToMessage(ctx, args);
    } catch (error) {
      console.error('[REED_ENGINE_RESPOND_FAILED]', error instanceof Error ? { message: error.message, stack: error.stack } : error);
      await ctx.runMutation(internal.reed.failAssistantMessage, {
        assistantMessageId: args.assistantMessageId,
        attempt: args.attempt,
        failedAt: Date.now(),
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return null;
  },
});

/**
 * One reply (docs/state-machines.md §4): takes in the person's messages, reads their photos,
 * thinks while folding in anything they add, and saves the reply as one to three bubbles. Null
 * when another attempt already owns the reply.
 */
export async function respondToMessage(ctx: ActionCtx, args: RespondArgs): Promise<(TurnResult & { surface: 'chat' | 'workout' | 'intake'; status: 'completed' | 'stale' }) | null> {
  const startedAt = Date.now();
  const deadlineAt = startedAt + args.budgetMs;
  const run = { assistantMessageId: args.assistantMessageId, attempt: args.attempt };
  const batch = await ctx.runMutation(internal.reedReplies.beginReply, { ...run, userMessageId: args.userMessageId });
  if (!batch) return null;
  const { attempt: _attempt, budgetMs: _budget, ...replyArgs } = args;
  const contextArgs = { ...replyArgs, userMessageId: batch.messages.at(-1)!._id, batchMessageIds: batch.messages.map(message => message._id), historyFrom: batch.historyFrom };
  let context = await ctx.runQuery(internal.reed.loadAssistantContext, contextArgs);
  const surface = replySurface(context.userMessage);
  const tracer = createTracer({ distinctId: context.profile._id, properties: { surface, thread_id: context.thread._id, assistant_message_id: args.assistantMessageId, batch_size: batch.messages.length } });
  try {
    const imageDeadline = Math.min(deadlineAt - 120_000, startedAt + 90_000);
    // Reading photos can take a while: say so, honestly, the moment it starts.
    let photosAnnounced = false;
    const announcePhotos = async (count: number) => {
      if (photosAnnounced) return;
      photosAnnounced = true;
      await ctx.runMutation(internal.reedReplies.setReplyActivity, { ...run, activity: count > 1 ? 'Looking at your photos' : 'Looking at your photo' }).catch(() => undefined);
    };
    const read = await Promise.all(batch.messages.map(message => readImages(ctx, message._id, tracer, imageDeadline, announcePhotos)));
    if (read.some(Boolean)) context = await ctx.runQuery(internal.reed.loadAssistantContext, contextArgs);

    const extras = await ctx.runQuery(internal.reedEngineData.loadTurnExtras, { profileId: context.profile._id, now: context.clientNow });
    const memory = extras.memory;
    const turnContext: TurnContext = {
      now: context.clientNow,
      person: { displayName: context.profile.displayName ?? null, timeZone: context.clientTimeZone ?? 'UTC', trainingProfile: context.journeySummary },
      memory,
      appState: context.currentAppState,
      timeline: context.appTimeline,
      reentry: context.reentryState,
      lastMessageAt: context.priorLastMessageAt,
      recentMessages: context.recentMessages,
      olderReactions: context.recentReactionSignals,
      momentum: extras.momentum,
      state: extras.state,
      agreement: extras.agreement,
      workoutContext: context.messageContext,
      activeContext: context.thread.activeContext ?? null,
      images: context.imageObservations.map(image => ({ index: image.sortOrder, id: `photo-${image.attachmentId}`, ...(image.imageKind ? { kind: image.imageKind as never } : {}), narrative: image.narrative, ok: image.status === 'analyzed' })),
      widgetChoices: { sessions: context.widgetChoices.sessions.map(session => ({ sessionId: session.sessionId, endedAt: session.endedAt })), presets: context.widgetChoices.presets },
    };
    const refs = { assistantMessageId: context.assistantMessage._id, userMessageId: context.userMessage._id, threadId: context.thread._id };
    const models = loadCoachModels(context.profile._id);
    const added = (rows: Array<{ content: string; createdAt: number }>) => rows.map(row => ({ content: row.content, at: row.createdAt }));
    const turn: TurnPort = {
      setActivity: activity => ctx.runMutation(internal.reedReplies.setReplyActivity, { ...run, activity }),
      takeAdded: async () => added((await ctx.runMutation(internal.reedReplies.steerReply, { ...run, take: true, finish: false })).messages),
      startWriting: async allowMore => added((await ctx.runMutation(internal.reedReplies.steerReply, { ...run, take: allowMore, finish: true })).messages),
      sendHoldingLine: content => ctx.runMutation(internal.reedReplies.sendHoldingLine, { ...run, content }),
      escalate: () => ctx.runMutation(internal.reedReplies.escalateReply, run),
    };
    const result = await runCoachTurn({
      surface,
      context: turnContext,
      message: renderTheirMessages(added(batch.messages), turnContext.person.timeZone),
      turn,
      ports: buildPorts(ctx, context.profile._id, context.clientNow, refs),
      models,
      tracer,
      reactionAllowed: context.reactionAllowed,
      deadlineAt,
      // The mode the reply was started (or retried) in; a Fast reply may still escalate.
      replyMode: context.assistantMessage.replyMode ?? 'fast',
      thinkingDeadlineAt: startedAt + Math.max(args.budgetMs, THINKING_REPLY_BUDGET_MS[surface]),
      onRecovery: phase => ctx.runMutation(internal.reed.markAssistantRecovery, { assistantMessageId: refs.assistantMessageId, threadId: refs.threadId, phase }),
    });
    const saved = await ctx.runMutation(internal.reed.completeAssistantMessage, {
      assistantMessageId: refs.assistantMessageId,
      attempt: args.attempt,
      threadId: refs.threadId,
      userMessageId: refs.userMessageId,
      content: result.bubbles?.[0] ?? result.text,
      ...(result.bubbles && result.bubbles.length > 1 ? { moreBubbles: result.bubbles.slice(1) } : {}),
      completedAt: Date.now(),
      effects: toEffectsArg(result.effects),
      ...(result.presentation.reaction ? { reaction: result.presentation.reaction as never } : {}),
      ...(result.presentation.widget ? { widget: result.presentation.widget } : {}),
      ...(result.presentation.ui ? { ui: result.presentation.ui } : {}),
      ...(result.presentation.replies ? { replies: result.presentation.replies } : {}),
      ...evalMetaArg(result),
    });
    return { ...result, surface, status: saved.status };
  } finally {
    await tracer.flush();
  }
}

/** A question change with only what is set (see toEffectsArg). */
function questionDraftArg(draft: QuestionDraft) {
  return {
    key: draft.key,
    ...(draft.ask ? { ask: draft.ask } : {}),
    ...(draft.about ? { about: draft.about } : {}),
    ...(draft.explanations?.length ? { explanations: draft.explanations.map(item => Object.fromEntries(Object.entries(item).filter(([, value]) => value !== undefined)) as typeof item) } : {}),
    ...(draft.close ? { close: { conclusion: draft.close.conclusion, ...(draft.close.held ? { held: draft.close.held } : {}) } } : {}),
    ...(draft.skills?.length ? { skills: draft.skills } : {}),
  };
}

const exerciseArg = ({ exerciseId, how, kind, muscle, name, unit }: OwnExercise) => ({ exerciseId, kind, muscle, name, ...(how ? { how } : {}), ...(unit ? { unit } : {}) });

/** Convex validators reject `undefined` inside arrays and objects; send only what is set. */
export function toEffectsArg(effects: TurnEffects) {
  return {
    notes: effects.notes.map(note => ({ key: note.key, kind: note.kind, text: note.text, confidence: note.confidence, source: note.source, ...(note.evidence ? { evidence: note.evidence } : {}), ...(note.dueOn ? { dueOn: note.dueOn } : {}), ...(note.until ? { until: note.until } : {}) })),
    retire: effects.retire,
    jobs: effects.jobs,
    ...(effects.questions?.length ? { questions: effects.questions.map(questionDraftArg) } : {}),
    ...(effects.plan ? { plan: effects.plan } : {}),
    ...(effects.workoutChange ? { workoutChange: effects.workoutChange } : {}),
    ...(effects.exercises?.length ? { exercises: effects.exercises.map(exerciseArg) } : {}),
    ...(effects.bodyweight ? { bodyweight: effects.bodyweight } : {}),
    ...(effects.activities?.length ? { activities: effects.activities.map(({ durationMinutes, ...activity }) => ({ ...activity, ...(durationMinutes ? { durationMinutes } : {}) })) } : {}),
    ...(effects.activeContext ? { activeContext: effects.activeContext } : {}),
    ...(effects.probe ? {
      probe: {
        kind: effects.probe.kind,
        prompt: effects.probe.prompt,
        ...(effects.probe.why ? { why: effects.probe.why } : {}),
        ...(effects.probe.options?.length ? { options: effects.probe.options } : {}),
        ...(effects.probe.testSpec ? {
          testSpec: {
            mode: effects.probe.testSpec.mode,
            label: effects.probe.testSpec.label,
            ...(effects.probe.testSpec.unit ? { unit: effects.probe.testSpec.unit } : {}),
          },
        } : {}),
      },
    } : {}),
    ...(effects.commitment ? { commitment: toCommitmentArg(effects.commitment) } : {}),
  };
}

function toCommitmentArg(draft: NonNullable<TurnEffects['commitment']>) {
  const woop = draft.woop ? Object.fromEntries(Object.entries(draft.woop).filter(([, text]) => typeof text === 'string' && text)) : {};
  return {
    title: draft.title,
    finishLine: draft.finishLine,
    dose: draft.dose,
    startsOn: draft.startsOn,
    endsOn: draft.endsOn,
    ...(draft.targetCount !== undefined ? { targetCount: draft.targetCount } : {}),
    ...(draft.reserveSkips !== undefined ? { reserveSkips: draft.reserveSkips } : {}),
    ...(Object.keys(woop).length ? { woop } : {}),
    ...(draft.leverUsed ? { leverUsed: draft.leverUsed } : {}),
  };
}

/** The brief and tool calls behind a reply, kept so a reply flagged as off becomes an eval case. */
function evalMetaArg(result: Pick<TurnResult, 'brief' | 'toolCalls'>) {
  const evalMeta = toEvalMeta(result);
  return evalMeta ? { evalMeta } : {};
}

/** Reads photos attached to the message. Returns true when something new was saved. */
async function readImages(ctx: ActionCtx, messageId: Id<'reedMessages'>, tracer: EngineTracer, deadlineAt: number, onReading?: (count: number) => Promise<void>) {
  const attachments: Array<{ _id: Id<'reedMessageAttachments'>; storageId: Id<'_storage'>; sortOrder: number; mediaType: string }> =
    await ctx.runQuery(internal.reed.loadPendingImageAttachments, { messageId });
  if (!attachments.length) return false;
  await onReading?.(attachments.length);
  const vision = engineModelRoles().vision;
  await Promise.all(attachments.map(async attachment => {
    try {
      const blob = await ctx.storage.get(attachment.storageId);
      if (!blob) throw new Error('The attached image is missing from storage.');
      const reading = await describeImage({ base64: Buffer.from(await blob.arrayBuffer()).toString('base64'), mediaType: attachment.mediaType || 'image/jpeg', index: attachment.sortOrder, models: vision, tracer, deadlineAt });
      await ctx.runMutation(internal.reed.saveImageAnalysis, {
        attachmentId: attachment._id,
        modelProvider: providerForModel(vision.primary.model),
        modelName: vision.primary.model,
        narrative: photoLine(reading),
        imageKind: reading.kind,
        ...(reading.extracted ? { extracted: reading.extracted } : {}),
        sensitive: reading.sensitive,
        status: 'analyzed',
      });
    } catch (error) {
      console.error('[REED_IMAGE_ANALYSIS_ERROR]', error instanceof Error ? error.message : error);
      await ctx.runMutation(internal.reed.saveImageAnalysis, {
        attachmentId: attachment._id,
        modelProvider: providerForModel(vision.primary.model),
        modelName: vision.primary.model,
        narrative: 'Reed could not read this photo clearly enough to use it.',
        status: 'failed',
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }));
  return true;
}

/** Work Reed promised to come back with. Posts the result to the chat. */
export const runJob = internalAction({
  args: { jobId: v.id('reedEngineJobs') },
  handler: async (ctx, { jobId }) => {
    const job = await ctx.runMutation(internal.reedEngineWrites.claimJob, { jobId });
    if (!job) return null;
    const tracer = createTracer({ distinctId: job.profileId, properties: { surface: 'background_job', job_kind: job.kind, job_id: jobId } });
    try {
      const now = Date.now();
      const { context } = await loadQuietContext(ctx, job.profileId, now);
      const result = await runBackgroundJob({
        job: { kind: job.kind, title: job.title, brief: job.brief },
        context,
        ports: buildPorts(ctx, job.profileId, now, null),
        models: unhurried(loadCoachModels(job.profileId)),
        tracer,
        deadlineAt: now + JOB_BUDGET_MS,
      });
      console.log('[REED_JOB_DONE]', { jobId, toolCalls: result.toolCalls.length, timedOut: result.timedOut });
      await ctx.runMutation(internal.reedEngineWrites.completeJob, {
        jobId,
        content: result.text,
        effects: toEffectsArg(result.effects),
        ...(result.presentation.widget ? { widget: result.presentation.widget } : {}),
        ...(result.presentation.ui ? { ui: result.presentation.ui } : {}),
        ...evalMetaArg(result),
      });
    } catch (error) {
      console.error('[REED_JOB_FAILED]', error instanceof Error ? error.message : error);
      await ctx.runMutation(internal.reedEngineWrites.failJob, { jobId, error: error instanceof Error ? error.message : String(error) });
    } finally {
      await tracer.flush();
    }
    return null;
  },
});

/** Reed deciding whether to speak first, after a workout or on a check-in. */
export async function decideOutreach(ctx: ActionCtx, args: { profileId: Id<'profiles'>; surface: 'session_review' | 'check_in'; situation: unknown; traceProperties?: Record<string, unknown> }) {
  const now = Date.now();
  const tracer = createTracer({ distinctId: args.profileId, properties: { surface: args.surface, ...args.traceProperties } });
  try {
    const { context } = await loadQuietContext(ctx, args.profileId, now);
    const models = unhurried(loadCoachModels(args.profileId));
    const result = await runOutreachTurn({
      surface: args.surface,
      context,
      situation: args.situation,
      ports: buildPorts(ctx, args.profileId, now, null),
      models: { thinker: models.thinker, voice: models.voice },
      tracer,
    });
    if (result.effects.notes.length || result.effects.retire.length || result.effects.questions?.length) {
      await ctx.runMutation(internal.reedEngineWrites.applyQuietEffects, { profileId: args.profileId, effects: toEffectsArg(result.effects) });
    }
    return result;
  } finally {
    await tracer.flush();
  }
}
