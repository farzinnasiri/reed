import { ConvexError, v } from 'convex/values';
import { replyModeValidator } from './reedEngineValues';
import { insertReply, pendingReply } from './reedReplies';
import { internalMutation, internalQuery } from './_generated/server';
import { classifyReentry, getOrCreateActiveThread } from './reed';
import { assignMessageChapter } from './reedChapters';

// Headless access to Reed for development and agent-driven testing. Internal only: callable from
// the Convex CLI or dashboard with deployment credentials, never from the app.

export const findProfileByEmail = internalQuery({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    const profile = await ctx.db.query('profiles').withIndex('by_email', q => q.eq('email', email.trim().toLowerCase())).first();
    return profile?._id ?? null;
  },
});

/** Writes a user message and a pending reply the same way `reed.sendMessage` does. */
export const startTurn = internalMutation({
  args: { profileId: v.id('profiles'), content: v.string(), shared: v.boolean(), replyMode: v.optional(replyModeValidator) },
  handler: async (ctx, { profileId, content, shared, replyMode }) => {
    const text = content.trim();
    if (!text) throw new ConvexError('Message cannot be empty.');
    const now = Date.now();
    const thread = await getOrCreateActiveThread(ctx, profileId, now);
    const priorLastMessageAt = thread.lastMessageAt ?? null;
    const chapterId = await assignMessageChapter(ctx, thread, now);
    const { state, recentTurnCount } = classifyReentry(priorLastMessageAt, now);
    const userMessageId = await ctx.db.insert('reedMessages', { chapterId, threadId: thread._id, profileId, role: 'user', content: text, source: shared ? 'shared' : 'typed', status: 'sent', createdAt: now, completedAt: now });
    // One reply at a time per thread, as in the app.
    if (await pendingReply(ctx, thread._id, now)) throw new ConvexError('Reed is still replying in this chat. Wait for it, then try again.');
    const assistantMessageId = await insertReply(ctx, { thread, chapterId, answersFrom: now, createdAt: now + 1, replyMode: replyMode ?? 'fast' });
    await ctx.db.patch(thread._id, { updatedAt: now, lastMessageAt: now });
    return { threadId: thread._id, userMessageId, assistantMessageId, priorLastMessageAt, reentryState: state, recentTurnCount, now };
  },
});
