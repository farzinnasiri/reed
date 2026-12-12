import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx, type QueryCtx } from './_generated/server';
import type { ReplyMode } from '../reed-engine/core/types';
import { withQuote } from '../domains/reed/quote';
import { answerByNotification } from './notificationAnswers';
import { EXPIRY_GRACE_MS, THINKING_REPLY_BUDGET_MS, replyBudgetMs, replySurface, type ReplySurface } from './reedEngineBudget';

// The life of one Reed reply (docs/state-machines.md §4). A reply is a pending assistant row:
//   received → reading → looking → writing → sent | failed
// It answers a batch of the person's messages, not one: everything they sent before it started
// reading, plus anything they add while it is still thinking. There is never more than one
// pending reply in a thread; what arrives once it is writing waits for a follow-up reply.

/** A burst of messages sent close together gets one reply: the run starts after this pause. */
export const BURST_WINDOW_MS = 1_500;
/** Most of the person's messages one reply takes in. */
const MAX_BATCH = 12;
/** Most messages folded into a reply while it thinks, per look. */
const MAX_STEER = 6;
/** The history Reed reads stays anchored until it passes HISTORY_MAX rows, then keeps the newest HISTORY_KEEP. */
export const HISTORY_KEEP = 20;
export const HISTORY_MAX = 30;
const MAX_ACTIVITY_CHARS = 60;
const MAX_HOLDING_CHARS = 160;
/** A pending reply older than any budget allows is dead even if its expiry never ran. */
const DEAD_AFTER_MS = Math.max(...Object.values(THINKING_REPLY_BUDGET_MS)) + EXPIRY_GRACE_MS + BURST_WINDOW_MS + 60_000;

export type ReplyArgs = {
  assistantMessageId: Id<'reedMessages'>;
  attempt: number;
  clientNow: number;
  clientTimeZone?: string;
  priorLastMessageAt: number | null;
  recentTurnCount: number;
  reentryState: 'hot' | 'warm' | 'cold';
  threadId: Id<'reedThreads'>;
  userMessageId: Id<'reedMessages'>;
};

/** The thread's pending reply, if any. A dead one is failed on the way, so it never blocks the chat. */
export async function pendingReply(ctx: MutationCtx, threadId: Id<'reedThreads'>, now = Date.now()) {
  const pending = await ctx.db.query('reedMessages').withIndex('by_thread_id_and_status', q => q.eq('threadId', threadId).eq('status', 'pending')).first();
  if (pending && now - pending.createdAt > DEAD_AFTER_MS) {
    await failReply(ctx, pending, 'The reply never finished.', now, { followUp: false });
    return null;
  }
  return pending;
}

/** A new pending reply that will answer the person's messages from `answersFrom` on. */
export async function insertReply(ctx: MutationCtx, args: { thread: Doc<'reedThreads'>; chapterId?: Id<'reedChapters'>; answersFrom: number; createdAt: number; replyMode: ReplyMode }) {
  return await ctx.db.insert('reedMessages', {
    ...(args.chapterId ? { chapterId: args.chapterId } : {}),
    threadId: args.thread._id,
    profileId: args.thread.profileId,
    role: 'assistant',
    content: '',
    source: 'system',
    status: 'pending',
    attempt: 1,
    answersFrom: args.answersFrom,
    createdAt: args.createdAt,
    replyMode: args.replyMode,
  });
}

/**
 * Starts the engine on a pending reply after `delayMs`, and the expiry that fails it if the run
 * dies. The expiry waits for the Thinking budget even for a Fast reply, which may escalate.
 */
export async function scheduleReply(ctx: MutationCtx, args: ReplyArgs, surface: ReplySurface, replyMode: ReplyMode, delayMs = 0) {
  const budgetMs = replyBudgetMs(surface, replyMode);
  await ctx.scheduler.runAfter(delayMs, internal.reedEngine.respond, { ...args, budgetMs });
  await ctx.scheduler.runAfter(delayMs + THINKING_REPLY_BUDGET_MS[surface] + EXPIRY_GRACE_MS, internal.reed.expireAssistantReply, { assistantMessageId: args.assistantMessageId, attempt: args.attempt });
}

/**
 * A reply ended (sent or failed). If the person wrote while it was writing, those messages were
 * not taken in: start the reply that answers them, now, without the burst pause. It runs in the
 * mode of the reply that ended.
 */
export async function startFollowUp(ctx: MutationCtx, threadId: Id<'reedThreads'>, at: number, replyMode: ReplyMode = 'fast') {
  const thread = await ctx.db.get(threadId);
  if (thread?.takenThrough === undefined || await pendingReply(ctx, threadId)) return null;
  const waiting = (await ctx.db.query('reedMessages')
    .withIndex('by_thread_id_and_created_at', q => q.eq('threadId', threadId).gt('createdAt', thread.takenThrough!))
    .take(MAX_BATCH * 2)).find(isPersonMessage);
  if (!waiting) return null;
  const assistantMessageId = await insertReply(ctx, { thread, chapterId: waiting.chapterId, answersFrom: waiting.createdAt, createdAt: at + 1, replyMode });
  await scheduleReply(ctx, {
    assistantMessageId,
    attempt: 1,
    clientNow: Date.now(),
    priorLastMessageAt: at,
    recentTurnCount: HISTORY_KEEP,
    reentryState: 'hot',
    threadId,
    userMessageId: waiting._id,
  }, replySurface(waiting), replyMode);
  return assistantMessageId;
}

/** Fails a reply in place. It moves to where it ended, after anything said while it ran. */
export async function failReply(ctx: MutationCtx, reply: Doc<'reedMessages'>, error: string, failedAt: number, options = { followUp: true }) {
  await ctx.db.patch(reply._id, {
    content: 'I hit a system issue while thinking. Try again in a moment.',
    status: 'failed',
    createdAt: Math.max(reply.createdAt, failedAt),
    completedAt: failedAt,
    error,
    widget: undefined,
    ui: undefined,
    replies: undefined,
    replyRecovery: undefined,
    replyStage: undefined,
    replyActivity: undefined,
    holdingSentAt: undefined,
  });
  // Something newer is being answered instead, so there is no failure to report.
  if (!options.followUp || await startFollowUp(ctx, reply.threadId, failedAt, reply.replyMode)) return;
  await answerByNotification(ctx, reply, 'I couldn\'t answer that just now. Open the chat to try again.');
}

function isPersonMessage(row: Doc<'reedMessages'>) {
  return row.role === 'user' && row.status === 'sent';
}

function ownsRun(reply: Doc<'reedMessages'> | null, attempt: number): reply is Doc<'reedMessages'> {
  return Boolean(reply && reply.role === 'assistant' && reply.status === 'pending' && (reply.attempt ?? 1) === attempt);
}

/** The person's messages after the thread's watermark (or from `from`, whichever is later), oldest first. */
async function untaken(ctx: QueryCtx, thread: Doc<'reedThreads'>, from: number, limit: number) {
  const taken = thread.takenThrough;
  const rows = await ctx.db.query('reedMessages')
    .withIndex('by_thread_id_and_created_at', q => taken !== undefined && taken >= from ? q.eq('threadId', thread._id).gt('createdAt', taken) : q.eq('threadId', thread._id).gte('createdAt', from))
    .take(limit * 2);
  return rows.filter(isPersonMessage).slice(0, limit);
}

/** Leading messages that can go into one reply: same surface as the first, stopping at the first that isn't. */
function sameSurfaceRun(rows: Doc<'reedMessages'>[], surface: ReplySurface) {
  const run: Doc<'reedMessages'>[] = [];
  for (const row of rows) {
    if (replySurface(row) !== surface) break;
    run.push(row);
  }
  return run;
}

async function hasAttachments(ctx: QueryCtx, messageId: Id<'reedMessages'>) {
  return Boolean(await ctx.db.query('reedMessageAttachments').withIndex('by_message_id_and_sort_order', q => q.eq('messageId', messageId)).first());
}

const batchMessage = v.object({ _id: v.id('reedMessages'), content: v.string(), createdAt: v.number() });
// Reed reads a quoted reply with the message it answers (domains/reed/quote.ts).
const toBatch = (row: Doc<'reedMessages'>) => ({ _id: row._id, content: withQuote(row.content, row.quote), createdAt: row.createdAt });

/**
 * received → reading. Takes in the messages this reply answers and fixes the history window.
 * A retry answers the same messages again, plus anything nobody has taken since.
 */
export const beginReply = internalMutation({
  args: {
    assistantMessageId: v.id('reedMessages'),
    attempt: v.number(),
    /** Replies scheduled before batches existed name their one message here. */
    userMessageId: v.optional(v.id('reedMessages')),
  },
  returns: v.union(v.null(), v.object({ messages: v.array(batchMessage), historyFrom: v.number() })),
  handler: async (ctx, args) => {
    const reply = await ctx.db.get(args.assistantMessageId);
    if (!ownsRun(reply, args.attempt)) return null;
    const thread = await ctx.db.get(reply.threadId);
    if (!thread) throw new ConvexError('Reed thread is missing.');
    const legacy = !reply.answersFrom && args.userMessageId ? await ctx.db.get(args.userMessageId) : null;
    const from = reply.answersFrom ?? legacy?.createdAt ?? reply.createdAt - 1;

    const own = reply.answersThrough === undefined ? [] : (await ctx.db.query('reedMessages')
      .withIndex('by_thread_id_and_created_at', q => q.eq('threadId', thread._id).gte('createdAt', from).lte('createdAt', reply.answersThrough!))
      .take(MAX_BATCH * 2)).filter(isPersonMessage);
    const fresh = await untaken(ctx, thread, from, MAX_BATCH);
    const all = [...own, ...fresh.filter(row => !own.some(mine => mine._id === row._id))].slice(0, MAX_BATCH);
    const batch = all.length ? sameSurfaceRun(all, replySurface(all[0])) : [];
    if (!batch.length) {
      await failReply(ctx, reply, 'There was no message to answer.', Date.now());
      return null;
    }

    const first = batch[0].createdAt;
    const through = batch.at(-1)!.createdAt;
    // Anchored history: keep the start where it is until the window grows past HISTORY_MAX rows.
    let historyFrom = Math.min(thread.historyFrom ?? 0, first);
    const window = await ctx.db.query('reedMessages')
      .withIndex('by_thread_id_and_created_at', q => q.eq('threadId', thread._id).gte('createdAt', historyFrom).lt('createdAt', first))
      .order('desc')
      .take(HISTORY_MAX + 1);
    if (window.length > HISTORY_MAX) historyFrom = window[HISTORY_KEEP - 1].createdAt;

    await ctx.db.patch(reply._id, { replyStage: 'reading', answersFrom: first, answersThrough: Math.max(reply.answersThrough ?? through, through) });
    await ctx.db.patch(thread._id, { takenThrough: Math.max(thread.takenThrough ?? through, through), historyFrom });
    return { messages: batch.map(toBatch), historyFrom };
  },
});

/** reading → looking, or a new honest label while looking. Never moves a reply back from writing. */
export const setReplyActivity = internalMutation({
  args: { assistantMessageId: v.id('reedMessages'), attempt: v.number(), activity: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const reply = await ctx.db.get(args.assistantMessageId);
    if (!ownsRun(reply, args.attempt) || reply.replyStage === 'writing') return null;
    const activity = args.activity.replace(/\s+/g, ' ').trim().slice(0, MAX_ACTIVITY_CHARS);
    if (reply.replyStage !== 'looking' || reply.replyActivity !== activity) await ctx.db.patch(reply._id, { replyStage: 'looking', replyActivity: activity || undefined });
    return null;
  },
});

/**
 * Double texting. While the reply is still thinking, takes in what the person added since (same
 * surface, no photos: photos are read before thinking starts). With `finish`, and nothing new to
 * take, moves the reply to writing; from then on new messages wait for a follow-up reply.
 * With `finish` and `take: false`, moves to writing whatever is waiting.
 */
export const steerReply = internalMutation({
  args: { assistantMessageId: v.id('reedMessages'), attempt: v.number(), take: v.boolean(), finish: v.boolean() },
  returns: v.object({ messages: v.array(batchMessage), writing: v.boolean() }),
  handler: async (ctx, args) => {
    const reply = await ctx.db.get(args.assistantMessageId);
    if (!ownsRun(reply, args.attempt)) return { messages: [], writing: false };
    if (reply.replyStage === 'writing') return { messages: [], writing: true };
    const thread = await ctx.db.get(reply.threadId);
    if (!thread) throw new ConvexError('Reed thread is missing.');

    if (args.take && reply.answersThrough !== undefined) {
      const surface = await batchSurface(ctx, reply);
      const fresh: Doc<'reedMessages'>[] = [];
      for (const row of await untaken(ctx, thread, reply.answersThrough + 1, MAX_STEER)) {
        if (replySurface(row) !== surface || await hasAttachments(ctx, row._id)) break;
        fresh.push(row);
      }
      if (fresh.length) {
        const through = fresh.at(-1)!.createdAt;
        await ctx.db.patch(reply._id, { answersThrough: through });
        await ctx.db.patch(thread._id, { takenThrough: Math.max(thread.takenThrough ?? through, through) });
        return { messages: fresh.map(toBatch), writing: false };
      }
    }
    if (args.finish) await ctx.db.patch(reply._id, { replyStage: 'writing', replyActivity: undefined });
    return { messages: [], writing: args.finish };
  },
});

async function batchSurface(ctx: QueryCtx, reply: Doc<'reedMessages'>) {
  const latest = await ctx.db.query('reedMessages')
    .withIndex('by_thread_id_and_created_at', q => q.eq('threadId', reply.threadId).eq('createdAt', reply.answersThrough!))
    .first();
  return latest ? replySurface(latest) : 'chat';
}

/** A Fast reply's thinking asked for more time (think_harder): from here on it runs as Thinking. */
export const escalateReply = internalMutation({
  args: { assistantMessageId: v.id('reedMessages'), attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const reply = await ctx.db.get(args.assistantMessageId);
    if (ownsRun(reply, args.attempt) && !reply.replyEscalated) await ctx.db.patch(reply._id, { replyEscalated: true });
    return null;
  },
});

/**
 * The holding line: one short real message ("pulling up your squat, give me a sec") when a reply
 * runs long. At most one per reply, and never once the reply is writing: the voice is told it was
 * sent, so it can't be sent after the voice started.
 */
export const sendHoldingLine = internalMutation({
  args: { assistantMessageId: v.id('reedMessages'), attempt: v.number(), content: v.string() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const reply = await ctx.db.get(args.assistantMessageId);
    const content = args.content.trim();
    if (!ownsRun(reply, args.attempt) || reply.replyStage === 'writing' || reply.holdingSentAt !== undefined || !content || content.length > MAX_HOLDING_CHARS) return false;
    const now = Date.now();
    await ctx.db.insert('reedMessages', {
      ...(reply.chapterId ? { chapterId: reply.chapterId } : {}),
      threadId: reply.threadId,
      profileId: reply.profileId,
      role: 'assistant',
      content,
      source: 'system',
      status: 'sent',
      createdAt: now,
      completedAt: now,
      replyOf: reply._id,
    });
    await ctx.db.patch(reply._id, { holdingSentAt: now });
    await ctx.db.patch(reply.threadId, { updatedAt: now, lastMessageAt: now });
    return true;
  },
});
