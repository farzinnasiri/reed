import { ConvexError, v } from 'convex/values';
import { internalQuery, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { requireViewerProfile } from './profiles';
import { loadProfileTimeZone } from './profileTimeZone';
import { isInternalArtifactMessage } from './reed';
import { replySurface } from './reedEngineBudget';
import { beliefAsNote } from './beliefs';
import { loadPersonModel } from './memoryConsolidation';
import { isThinkingPrelude } from '../domains/reed/message-semantics';
import type { EvalFlagSnapshot, EvalSurface } from './reedEvalFlagValues';

// The owner marks a Reed reply as "off" in the app. The flag keeps their correction and the turn as
// it stood when flagged (the reply, what asked for it, the brief and tool calls behind it, the
// conversation before it and what Reed knew), so it can become an eval case even after the chat and
// memory move on. `pnpm evals:pull` writes them to evals/cases/flagged.

const NOTE_MAX_CHARS = 1_000;
const RECENT_MESSAGES = 10;
const RECENT_MESSAGE_MAX_CHARS = 4_000;
const ACTIVE_NOTES = 40;
const MENTAL_MODEL_MAX_CHARS = 8_000;
const THREAD_FLAG_LIMIT = 200;
const EXPORT_DEFAULT_LIMIT = 100;
const EXPORT_MAX_LIMIT = 500;

/** Mark a reply as off, or change the correction on one already marked. */
export const flagMessage = mutation({
  args: { assistantMessageId: v.id('reedMessages'), note: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const message = await loadFlaggableReply(ctx, profile._id, args.assistantMessageId);
    const now = Date.now();
    const existing = await ctx.db.query('reedEvalFlags').withIndex('by_assistant_message_id', q => q.eq('assistantMessageId', message._id)).unique();
    if (existing) {
      // No note means "flag it" again (a repeat tap); the snapshot stays as first captured.
      if (args.note !== undefined) await ctx.db.patch(existing._id, { note: cleanNote(args.note), updatedAt: now });
      return null;
    }
    const turn = await captureTurn(ctx, message);
    const note = args.note === undefined ? undefined : cleanNote(args.note);
    await ctx.db.insert('reedEvalFlags', {
      profileId: profile._id,
      threadId: message.threadId,
      assistantMessageId: message._id,
      ...(turn.userMessageId ? { userMessageId: turn.userMessageId } : {}),
      ...(note ? { note } : {}),
      flaggedAt: now,
      updatedAt: now,
      snapshot: turn.snapshot,
    });
    return null;
  },
});

export const unflagMessage = mutation({
  args: { assistantMessageId: v.id('reedMessages') },
  returns: v.null(),
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const message = await ctx.db.get(args.assistantMessageId);
    if (message && message.profileId !== profile._id) throw new ConvexError('That response is not available.');
    const flag = await ctx.db.query('reedEvalFlags').withIndex('by_assistant_message_id', q => q.eq('assistantMessageId', args.assistantMessageId)).unique();
    if (!flag) return null;
    if (flag.profileId !== profile._id) throw new ConvexError('That response is not available.');
    await ctx.db.delete(flag._id);
    return null;
  },
});

/** The replies marked off in one thread, newest first, for the "Off" state in the chat. */
export const listForThread = query({
  args: { threadId: v.id('reedThreads') },
  returns: v.array(v.object({ assistantMessageId: v.id('reedMessages'), note: v.union(v.string(), v.null()), flaggedAt: v.number() })),
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const thread = await ctx.db.get(args.threadId);
    if (!thread || thread.profileId !== profile._id) throw new ConvexError('Thread not found.');
    const flags = await ctx.db.query('reedEvalFlags').withIndex('by_thread_id_and_flagged_at', q => q.eq('threadId', thread._id)).order('desc').take(THREAD_FLAG_LIMIT);
    return flags.map(flag => ({ assistantMessageId: flag.assistantMessageId, note: flag.note ?? null, flaggedAt: flag.flaggedAt }));
  },
});

/** Flagged turns for `pnpm evals:pull`, newest first. */
export const exportFlags = internalQuery({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const requested = args.limit ?? EXPORT_DEFAULT_LIMIT;
    const limit = Number.isFinite(requested) ? Math.min(EXPORT_MAX_LIMIT, Math.max(1, Math.floor(requested))) : EXPORT_DEFAULT_LIMIT;
    // Flags are inserted when flagged, so creation order is flaggedAt order.
    const flags = await ctx.db.query('reedEvalFlags').order('desc').take(limit);
    return flags.map(flag => ({
      id: flag._id,
      profileId: flag.profileId,
      threadId: flag.threadId,
      assistantMessageId: flag.assistantMessageId,
      userMessageId: flag.userMessageId ?? null,
      note: flag.note ?? null,
      flaggedAt: flag.flaggedAt,
      updatedAt: flag.updatedAt,
      snapshot: flag.snapshot,
    }));
  },
});

function cleanNote(note: string) {
  const trimmed = note.trim().slice(0, NOTE_MAX_CHARS).trim();
  return trimmed || undefined;
}

async function loadFlaggableReply(ctx: QueryCtx, profileId: Id<'profiles'>, messageId: Id<'reedMessages'>) {
  const message = await ctx.db.get(messageId);
  if (!message || message.profileId !== profileId || message.role !== 'assistant' || message.status !== 'sent' || isInternalArtifactMessage(message)) {
    throw new ConvexError('That response is not available to flag.');
  }
  return message;
}

function isConversationLine(message: Doc<'reedMessages'>) {
  return message.status === 'sent' && message.content.trim().length > 0 && !isThinkingPrelude(message) && !isInternalArtifactMessage(message);
}

function surfaceOf(reply: Doc<'reedMessages'>, user: Doc<'reedMessages'> | null): EvalSurface {
  if (reply.source === 'background_coach') return reply.clientNonce?.startsWith('job:') ? 'background_job' : 'outreach';
  return user ? replySurface(user) : 'chat';
}

/** The notes and picture Reed carried for this person, from whichever memory tables they use. */
async function activeMemory(ctx: MutationCtx, profileId: Id<'profiles'>) {
  const person = await loadPersonModel(ctx, profileId);
  if (person) {
    const beliefs = await ctx.db.query('beliefs').withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId).eq('status', 'active')).take(ACTIVE_NOTES);
    return { notes: beliefs.map(beliefAsNote), mentalModel: person.summary.trim() || undefined };
  }
  const [notes, models] = await Promise.all([
    ctx.db.query('reedMemoryNotes').withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId).eq('status', 'active')).take(ACTIVE_NOTES),
    ctx.db.query('reedCoachMentalModels').withIndex('by_profile_id_and_updated_at', q => q.eq('profileId', profileId)).order('desc').take(1),
  ]);
  return { notes, mentalModel: models[0]?.content };
}

async function captureTurn(ctx: MutationCtx, reply: Doc<'reedMessages'>): Promise<{ userMessageId: Id<'reedMessages'> | null; snapshot: EvalFlagSnapshot }> {
  // Enough rows to find the message it answered and ten lines before it, past preludes and artifacts.
  const before = (await ctx.db.query('reedMessages')
    .withIndex('by_thread_id_and_created_at', q => q.eq('threadId', reply.threadId).lt('createdAt', reply.createdAt))
    .order('desc')
    .take(RECENT_MESSAGES * 2 + 10)).filter(isConversationLine);
  // A reply Reed sent unprompted (a job result, a check-in) answers no message of its own.
  const userIndex = reply.source === 'background_coach' ? -1 : before.findIndex(row => row.role === 'user');
  const user = userIndex >= 0 ? before[userIndex] : null;
  const earlier = before.slice(userIndex + 1, userIndex + 1 + RECENT_MESSAGES).reverse();

  const [memory, timeZone] = await Promise.all([activeMemory(ctx, reply.profileId), loadProfileTimeZone(ctx, reply.profileId)]);
  const { notes } = memory;
  const mentalModel = memory.mentalModel?.slice(0, MENTAL_MODEL_MAX_CHARS);

  return {
    userMessageId: user?._id ?? null,
    snapshot: {
      surface: surfaceOf(reply, user),
      ...(user ? { userMessage: user.content } : {}),
      assistantReply: reply.content,
      ...(reply.evalMeta?.brief ? { brief: reply.evalMeta.brief } : {}),
      ...(reply.evalMeta?.toolCalls ? { toolCalls: reply.evalMeta.toolCalls } : {}),
      recentMessages: earlier.map(row => ({ role: row.role, content: row.content.slice(0, RECENT_MESSAGE_MAX_CHARS), at: row.createdAt })),
      activeNotes: notes.map(note => ({ key: note.key, kind: note.kind, text: note.text, source: note.source })),
      ...(mentalModel ? { mentalModel } : {}),
      timeZone,
    },
  };
}
