"use node";

import { v } from 'convex/values';
import { internalAction, type ActionCtx } from './_generated/server';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { createHash } from 'node:crypto';
import { createTracer, engineModelRoles, providerForModel, reflect } from '../reed-engine';
import { loadPersonMemory } from './reedEngine';

// Twice a day Reed steps back and updates what he knows about people who trained or talked to
// him recently: the mental model, the longer threads (journeys) and his notes.

const RECONCILE_WINDOW_MS = 12 * 60 * 60 * 1000;
const MAX_CHANGED_PROFILES = 25;

export const reconcileRecentlyChanged = internalAction({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const profileIds: Array<Id<'profiles'>> = await ctx.runQuery(internal.reedCoachingMemory.collectRecentlyChangedProfiles, {
      limit: MAX_CHANGED_PROFILES,
      windowStartAt: now - RECONCILE_WINDOW_MS,
    });
    for (const profileId of profileIds) await reconcileProfile(ctx, profileId, now);
    return { processed: profileIds.length };
  },
});

export const reconcileProfileNow = internalAction({
  args: { profileId: v.id('profiles') },
  handler: async (ctx, args) => {
    await reconcileProfile(ctx, args.profileId, Date.now());
    return null;
  },
});

async function reconcileProfile(ctx: ActionCtx, profileId: Id<'profiles'>, now: number) {
  const context = await ctx.runQuery(internal.reedCoachingMemory.loadReconciliationContext, { profileId, now });
  if (!context) return;
  if (context.messages.length === 0 && context.sessions.length === 0) return;

  const sourceFingerprint = simpleHash(JSON.stringify({
    messages: context.messages.map((message: { content: string; createdAt: number; role: string }) => [message.createdAt, message.role, message.content]),
    sessions: context.sessions.map((session: { durationMin: number | null; endedAt: number | null; id: string; startedAt: number }) => [session.id, session.startedAt, session.endedAt, session.durationMin]),
  }));
  if (sourceFingerprint === context.latestSourceFingerprint) return;

  const memoryModels = engineModelRoles().memory;
  const tracer = createTracer({ distinctId: profileId, properties: { surface: 'memory' } });
  try {
    const memory = await loadPersonMemory(ctx, profileId, now);
    const timeZone = (await ctx.runQuery(internal.reedEngineData.loadPersonContext, { profileId, now })).timeZone;
    const result = await reflect({
      memory,
      now,
      timeZone,
      evidence: { messages: context.messages, sessions: context.sessions, trainingProfile: context.deterministicJourney },
      models: memoryModels,
      tracer,
    });
    await ctx.runMutation(internal.reedEngineWrites.saveReflection, {
      profileId,
      mentalModel: result.changed || !memory.mentalModel ? result.mentalModel.slice(0, 2400) : null,
      modelName: memoryModels.primary.model,
      modelProvider: providerForModel(memoryModels.primary.model),
      promptHash: 'character',
      sourceFingerprint,
      sourceThroughAt: context.sourceThroughAt,
      journeys: result.changed || !memory.journeys.length ? result.journeys.map(journey => ({ ...journey, title: journey.title.slice(0, 80), summary: journey.summary.slice(0, 1200) })) : null,
      notesToSave: result.notesToSave,
      notesToRetire: result.notesToRetire,
      notesToMakePast: result.notesToMakePast,
      merges: result.merges,
    });
  } catch (error) {
    await ctx.runMutation(internal.reedCoachingMemory.saveReconciliationFailure, {
      error: error instanceof Error ? error.message : String(error),
      failedAt: Date.now(),
      profileId,
      sourceFingerprint,
      sourceThroughAt: context.sourceThroughAt,
    });
  } finally {
    await tracer.flush();
  }
}

function simpleHash(input: string) {
  return `s${createHash('sha256').update(input).digest('hex').slice(0, 32)}`;
}
