"use node";

import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { internalAction } from './_generated/server';
import { respondToMessage } from './reedEngine';
import { REPLY_BUDGET_MS } from './reedEngineBudget';

// Talk to Reed without the app:
//   npx convex run reedEngineDev:converse '{"email":"someone@example.com","message":"How did my week go?"}'
// Pass "shared": true to hand Reed something to take in, as Settings does.
// The exchange is saved in that person's chat, exactly as if they had typed it, and the result
// includes the thinker's brief and tool calls for inspection.

export const converse = internalAction({
  args: { email: v.optional(v.string()), profileId: v.optional(v.id('profiles')), message: v.string(), shared: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const profileId: Id<'profiles'> | null = args.profileId ?? (args.email ? await ctx.runQuery(internal.reedEngineDevData.findProfileByEmail, { email: args.email }) : null);
    if (!profileId) throw new ConvexError('No profile found. Pass profileId or the email of an existing account.');
    const turn = await ctx.runMutation(internal.reedEngineDevData.startTurn, { profileId, content: args.message, shared: args.shared ?? false });
    const started = Date.now();
    let result;
    try {
      result = await respondToMessage(ctx, {
        assistantMessageId: turn.assistantMessageId,
        attempt: 1,
        budgetMs: REPLY_BUDGET_MS[args.shared ? 'intake' : 'chat'],
        userMessageId: turn.userMessageId,
        threadId: turn.threadId,
        clientNow: turn.now,
        priorLastMessageAt: turn.priorLastMessageAt,
        recentTurnCount: turn.recentTurnCount,
        reentryState: turn.reentryState,
      });
    } catch (error) {
      // Same as the real path: a failed turn must never stay pending, or the app blocks sending.
      await ctx.runMutation(internal.reed.failAssistantMessage, { assistantMessageId: turn.assistantMessageId, failedAt: Date.now(), error: error instanceof Error ? error.message : String(error) });
      throw error;
    }
    if (!result) throw new ConvexError('That reply was already handled by another run.');
    return { reply: result.text, bubbles: result.bubbles, holdingLine: result.holdingLine, presentation: result.presentation, effects: result.effects, brief: result.brief, toolCalls: result.toolCalls, surface: result.surface, timedOut: result.timedOut, seconds: Math.round((Date.now() - started) / 100) / 10 };
  },
});
