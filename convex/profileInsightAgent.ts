"use node";

import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalAction, type ActionCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { createTracer, hasApiKeyForModel, invokeResilient, DEFAULT_RETRY, type EngineTracer } from '../reed-engine';
import { soulSection } from '../reed-engine/prompts/roles';
import { engineModelRoles } from '../reed-engine/models/roles';

// REED_PROFILE_INSIGHT_MODEL and friends (reed-engine/models/roles.ts).
const MODEL_NAME = engineModelRoles().profileInsight.primary.model;

type InsightSnapshot = Awaited<ReturnType<typeof loadSnapshot>>;

export const generate = internalAction({
  args: {
    generation: v.number(),
    profileId: v.id('profiles'),
    reason: v.union(v.literal('daily_refresh'), v.literal('session_ended'), v.literal('profile_updated'), v.literal('body_updated')),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    try {
      const snapshot = await loadSnapshot(ctx, args.profileId, args.reason);
      const tracer = createTracer({ distinctId: args.profileId, properties: { surface: 'profile_insight', reason: args.reason } });
      try {
        const fallback = deterministicInsight(snapshot);
        const content = await writeInsight(snapshot, fallback, tracer);
        await ctx.runMutation(internal.profileInsight.saveGenerated, {
          generation: args.generation,
          profileId: args.profileId,
          content,
          modelName: MODEL_NAME,
          sourceChangedAt: snapshot.sourceChangedAt,
          sourceFingerprint: snapshot.fingerprint,
        });
      } finally {
        await tracer.flush();
      }
    } catch (error) {
      console.error('[PROFILE_INSIGHT_ERROR]', error instanceof Error ? { message: error.message, stack: error.stack } : error);
      await ctx.runMutation(internal.profileInsight.saveFailed, {
        error: error instanceof Error ? error.message : String(error),
        generation: args.generation,
        profileId: args.profileId,
      });
    }
    return null;
  },
});

async function loadSnapshot(ctx: ActionCtx, profileId: Id<'profiles'>, reason: string) {
  const data = await ctx.runQuery(internal.profileInsightData.snapshot, { profileId });
  return {
    ...data,
    reason,
    fingerprint: simpleHash(JSON.stringify({ data, reason })),
    sourceChangedAt: Date.now(),
  };
}

async function writeInsight(snapshot: InsightSnapshot, fallback: string, tracer: EngineTracer) {
  if (!hasApiKeyForModel(MODEL_NAME)) return fallback;
  const system = [
    soulSection(),
    'Write one short insight for their profile page, speaking to them directly ("I", "you").',
    'One paragraph, 35-70 words. Scan everything provided and surface the single most useful pattern for their next decision, or combine two related signals when that is clearer. Don\'t list everything.',
    'Onboarding motivations and practice levels are starting context, not logged training. Don\'t invent equipment, seasons or dates, and don\'t judge body composition from weight alone.',
    'If there is too little data, say the one next action that would give you something to work with.',
  ].join('\n\n');
  try {
    const text = await invokeResilient(engineModelRoles().profileInsight, async (model, _spec, signal) => {
      const result = await model.invoke([new SystemMessage(system), new HumanMessage(JSON.stringify(snapshot))], { signal, callbacks: tracer.callbacks('reed.profile_insight') });
      return textFromContent(result.content);
    }, DEFAULT_RETRY);
    return text || fallback;
  } catch {
    return fallback;
  }
}

function deterministicInsight(snapshot: InsightSnapshot) {
  if (!snapshot.trainingProfile) return 'Complete your profile so I can build around your practices and your week.';
  if (snapshot.week.sets > 0) return `I see ${snapshot.week.activeDays} active ${snapshot.week.activeDays === 1 ? 'day' : 'days'} this week, with ${snapshot.week.topGroups[0] ?? 'training'} carrying the clearest signal. Keep the next session aligned with ${snapshot.topMotivation?.toLowerCase() ?? 'your priorities'} rather than adding work just to fill space.`;
  return `This week has no logged training yet. One completed session will help me build around ${snapshot.topMotivation?.toLowerCase() ?? 'what matters to you'} and your available time.`;
}

function textFromContent(content: unknown): string {
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) return content.map(part => typeof part === 'object' && part && 'text' in part ? String((part as { text: unknown }).text) : '').join('').trim();
  return '';
}

function simpleHash(value: string) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) hash = Math.imul(31, hash) + value.charCodeAt(index) | 0;
  return `h${(hash >>> 0).toString(16)}`;
}
