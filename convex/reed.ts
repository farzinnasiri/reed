import { sessionDurationSeconds } from '../domains/workout/session-duration';
import { canReedReact } from '../domains/reed/reactions';
import { quoteExcerpt, withQuote } from '../domains/reed/quote';
import { messageReactionValidator } from './reedReactionValues';
import { reedMessageContextValidator, validateReedMessageContext, reedMessageContextLine } from './reedSessionContext';
export { getSessionWhisper } from './reedSessionWhispers';
import { paginationOptsValidator } from 'convex/server';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import { internalMutation, internalQuery, mutation, query } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import type { MutationCtx, QueryCtx } from './_generated/server';
import { requireViewerProfile } from './profiles';
import { loadProfileTimeZone } from './profileTimeZone';
import { sanitizeReedPresentation } from './reedWidgets';
import { describeReedUi, sanitizeReedUi } from '../reed-engine/ui/types';
import { isActiveContextEmpty } from '../reed-engine/active-context';
import { applyTurnEffects } from './reedEngineWrites';
import { replyModeValidator, turnEffectsValidator } from './reedEngineValues';
import { evalMetaValidator, type EvalMeta } from './reedEvalFlagValues';
import { replySurface } from './reedEngineBudget';
import { answerByNotification } from './notificationAnswers';
import { BURST_WINDOW_MS, HISTORY_MAX, failReply, insertReply, pendingReply, scheduleReply, startFollowUp, type ReplyArgs } from './reedReplies';
import schema from './schema';
import { assignMessageChapter, chapterGapMinutes, chapterMetadata, startsNewChapter } from './reedChapters';
import { recordUserReply } from './speakingGate';

const DEFAULT_REED_SYSTEM_PROMPT = `You are Reed, a precise training coach inside a fitness app.
You are warm, direct, and concise. You help the user understand training, momentum, recovery, and next focus.
If the user asks you to create, edit, delete, log, save, or update app data, politely say you cannot do that from chat yet because you do not have those tools, then give the safest manual next step.
If data is missing or context is weak, say so plainly and ask one narrow follow-up.
Use the profile and memory context when present. Do not pretend to know facts not in context.`;

const HOT_AFTER_MS = 5 * 60 * 1000;
const WARM_AFTER_MS = 60 * 60 * 1000;
// Every reply sees the same recent window, however long the gap; older messages live in the
// journal (one entry per day, written by convex/reedMemory.ts once a day's talk goes quiet).
const RECENT_WINDOW = 20;
/** A reply is one to three chat bubbles. */
const MAX_BUBBLES = 3;
const HOT_RECENT_MESSAGE_COUNT = RECENT_WINDOW;
const WARM_RECENT_MESSAGE_COUNT = RECENT_WINDOW;
const COLD_RECENT_MESSAGE_COUNT = RECENT_WINDOW;
/** How long after the last message of a day its journal entry is written. */
const JOURNAL_AFTER_MS = 45 * 60 * 1000;
const MAX_SHARED_CHARACTERS = 20_000;
const MAX_REED_IMAGE_ATTACHMENTS = 5;
const MAX_MESSAGE_PAGE_SIZE = 50;
const MAX_REED_IMAGE_BYTES = 8 * 1024 * 1024;
const DEFAULT_PROMPT_KEY = 'reed_chat_system';
const composerSourceValidator = v.union(v.literal('quick-action'), v.literal('typed'), v.literal('voice'));
const reentryStateValidator = v.union(v.literal('hot'), v.literal('warm'), v.literal('cold'));

type StorageMetadata = {
  _id: Id<'_storage'>;
  contentType?: string;
  size: number;
};

type ReedAppTimelineEvent = {
  at: number;
  summary: string;
};

const quickActionValidator = v.object({
  id: v.string(),
  label: v.string(),
  prompt: v.string(),
  sortOrder: v.number(),
});

const DEFAULT_QUICK_ACTIONS = [
  {
    id: 'week-review',
    label: 'How did this week go?',
    prompt: 'How did this week go?',
    sortOrder: 10,
  },
  {
    id: 'next-focus',
    label: 'Next focus',
    prompt: 'What should I focus on next?',
    sortOrder: 20,
  },
  {
    id: 'check-progress',
    label: 'Check my progress',
    prompt: 'Am I improving on my recent training?',
    sortOrder: 30,
  },
] as const;

const reedImageAttachmentInputValidator = v.object({
  storageId: v.id('_storage'),
});

// evalMeta (the thinker's brief and tool calls) is for eval cases only; it never goes to the client.
const { evalMeta: _evalMeta, ...clientMessageFields } = schema.tables.reedMessages.validator.fields;
const messageFields = {
  ...clientMessageFields,
  _id: v.id('reedMessages'), _creationTime: v.number(),
  attachments: v.array(v.object({
    _id: v.id('reedMessageAttachments'), height: v.null(), width: v.null(),
    mediaType: schema.tables.reedMessageAttachments.validator.fields.mediaType,
    status: schema.tables.reedMessageAttachments.validator.fields.status,
    sortOrder: v.number(), url: v.string(),
  })),
};
const messageValidator = v.object(messageFields);
const relatedMessageValidator = v.object({ ...messageFields, relatedSession: v.union(v.null(), v.object({
  endedAt: v.number(), exerciseCount: v.number(), sessionId: v.id('liveSessions'), startedAt: v.number(),
  manualDurationSeconds: v.optional(v.number()),
})) });

export const getOrCreateThread = mutation({
  args: {},
  handler: async ctx => {
    const profile = await requireViewerProfile(ctx);
    return await getOrCreateActiveThread(ctx, profile._id, Date.now());
  },
});

export const listMessages = query({
  args: { limit: v.optional(v.number()) },
  returns: v.object({ hasMore: v.boolean(), messages: v.array(messageValidator) }),
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const thread = await getActiveThread(ctx, profile._id);
    if (!thread) return { hasMore: false, messages: [] };

    const limit = Number.isFinite(args.limit ?? 40) ? Math.min(Math.max(Math.floor(args.limit ?? 40), 1), 200) : 40;
    const rows = await ctx.db
      .query('reedMessages')
      .withIndex('by_thread_id_and_created_at', q => q.eq('threadId', thread._id))
      .order('desc')
      .take(limit + 1);

    const visibleRows = rows.filter(message => !isInternalArtifactMessage(message));
    const messages = await attachMessageImages(ctx, visibleRows.slice(0, limit).reverse());

    return {
      hasMore: rows.length > limit,
      messages,
    };
  },
});


export const listMessagesPaginated = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: v.object({
    page: v.array(relatedMessageValidator), isDone: v.boolean(), continueCursor: v.string(),
    splitCursor: v.optional(v.union(v.string(), v.null())),
    pageStatus: v.optional(v.union(v.literal('SplitRecommended'), v.literal('SplitRequired'), v.null())),
  }),
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const thread = await getActiveThread(ctx, profile._id);
    if (!thread) {
      return {
        continueCursor: '',
        isDone: true,
        page: [],
      };
    }

    const result = await ctx.db
      .query('reedMessages')
      .withIndex('by_thread_id_and_created_at', q => q.eq('threadId', thread._id))
      .order('desc')
      .paginate({ ...args.paginationOpts, numItems: Number.isFinite(args.paginationOpts.numItems)
        ? Math.min(MAX_MESSAGE_PAGE_SIZE, Math.max(1, Math.floor(args.paginationOpts.numItems))) : MAX_MESSAGE_PAGE_SIZE });

    const page = await attachMessageImages(ctx, result.page.filter(message => !isInternalArtifactMessage(message)));
    return {
      ...result,
      page: await attachRelatedSessions(ctx, profile._id, page),
    };
  },
});

export const getPresence = query({
  args: { now: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const thread = await getActiveThread(ctx, profile._id);
    const now = args.now ?? thread?.lastMessageAt ?? 0;
    const lastMessageAt = thread?.lastMessageAt ?? null;
    const reentryState = classifyReentry(lastMessageAt, now).state;
    const chapter = thread?.currentChapterId ? await ctx.db.get(thread.currentChapterId) : null;
    return { lastMessageAt, reentryState, currentChapterId: chapter?._id ?? null,
      wouldStartNewChapter: startsNewChapter(chapter ? Math.max(lastMessageAt ?? 0, chapter.startedAt) : lastMessageAt, now, chapterGapMinutes(), chapter?.closedAt),
      chapterGapMinutes: chapterGapMinutes(),
      chapterClosedAt: chapter?.closedAt ?? null,
      timeZone: await loadProfileTimeZone(ctx, profile._id),
      chapter: chapter ? await chapterMetadata(ctx, chapter) : null,
      previousChapter: chapter?.previousChapterId ? await ctx.db.get(chapter.previousChapterId).then(row => row ? chapterMetadata(ctx, row) : null) : null,
    };
  },
});

export const getChapterHeader = query({
  args: { chapterId: v.id('reedChapters') },
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const chapter = await ctx.db.get(args.chapterId);
    if (!chapter || chapter.profileId !== profile._id) throw new ConvexError('Chapter not found.');
    return await chapterMetadata(ctx, chapter);
  },
});

export const listChapterMessages = query({
  args: { chapterId: v.id('reedChapters'), paginationOpts: paginationOptsValidator },
  returns: v.object({ page: v.array(relatedMessageValidator), isDone: v.boolean(), continueCursor: v.string(), splitCursor: v.optional(v.union(v.string(), v.null())), pageStatus: v.optional(v.union(v.literal('SplitRecommended'), v.literal('SplitRequired'), v.null())) }),
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const chapter = await ctx.db.get(args.chapterId);
    if (!chapter || chapter.profileId !== profile._id) throw new ConvexError('Chapter not found.');
    const result = await ctx.db.query('reedMessages').withIndex('by_chapter_id_and_created_at', q => q.eq('chapterId', chapter._id)).order('desc').paginate({ ...args.paginationOpts, numItems: Number.isFinite(args.paginationOpts.numItems) ? Math.min(MAX_MESSAGE_PAGE_SIZE, Math.max(1, Math.floor(args.paginationOpts.numItems))) : 30 });
    const page = await attachMessageImages(ctx, result.page.filter(message => !isInternalArtifactMessage(message)));
    return { ...result, page: await attachRelatedSessions(ctx, profile._id, page) };
  },
});

export const setMessageReaction = mutation({
  args: { messageId: v.id('reedMessages'), reaction: v.union(messageReactionValidator, v.null()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const message = await ctx.db.get(args.messageId);
    if (!message || message.profileId !== profile._id || message.role !== 'assistant' || message.status !== 'sent' || isInternalArtifactMessage(message)) {
      throw new ConvexError('That response is not available for reactions.');
    }
    if (message.reaction === (args.reaction ?? undefined)) return null;
    await ctx.db.patch(message._id, { reaction: args.reaction ?? undefined, reactionUpdatedAt: Date.now() });
    return null;
  },
});

export const listQuickActions = query({
  args: {},
  returns: v.array(quickActionValidator),
  handler: async ctx => {
    await requireViewerProfile(ctx);
    return [...DEFAULT_QUICK_ACTIONS].sort((left, right) => left.sortOrder - right.sortOrder);
  },
});

// Initial fallback for the two suggestions beside the chat mascot. Keep this separate from
// Today/composer starters so it can later become contextual without changing their contract.
export const listNextSuggestions = query({
  args: {},
  returns: v.array(quickActionValidator),
  handler: async ctx => {
    await requireViewerProfile(ctx);
    return DEFAULT_QUICK_ACTIONS.filter(action => action.id === 'next-focus' || action.id === 'check-progress');
  },
});

export const generateImageUploadUrl = mutation({
  args: {},
  handler: async ctx => {
    await requireViewerProfile(ctx);
    return await ctx.storage.generateUploadUrl();
  },
});

export const sendMessage = mutation({
  args: {
    context: v.optional(reedMessageContextValidator),
    attachments: v.optional(v.array(reedImageAttachmentInputValidator)),
    clientNonce: v.optional(v.string()),
    clientNow: v.optional(v.number()),
    clientTimeZone: v.optional(v.string()),
    content: v.string(),
    source: composerSourceValidator,
    /** Fast (default) or Thinking. Only a message that starts a reply sets its mode; one that joins a running reply leaves it as it is. */
    replyMode: v.optional(replyModeValidator),
    /** The message this one answers directly. One that can't be quoted (gone, someone else's) is dropped, not the message. */
    quoteId: v.optional(v.id('reedMessages')),
  },
  returns: v.object({ threadId: v.id('reedThreads'), userMessageId: v.id('reedMessages'), assistantMessageId: v.union(v.id('reedMessages'), v.null()) }),
  handler: async (ctx, args) => {
    if (args.content.trim().length > 8000) throw new ConvexError('Message is too long.');
    return await startTurn(ctx, await requireViewerProfile(ctx), args);
  },
});

/**
 * Hands Reed something to take in, from outside the chat (Settings, later the share sheet):
 * notes from another assistant, photos. It lands in the chat like any message and goes through
 * the same engine; only the situation Reed is told about differs.
 */
export const shareWithReed = mutation({
  args: {
    attachments: v.optional(v.array(reedImageAttachmentInputValidator)),
    clientNonce: v.optional(v.string()),
    clientNow: v.optional(v.number()),
    clientTimeZone: v.optional(v.string()),
    content: v.string(),
  },
  handler: async (ctx, args) => {
    if (args.content.trim().length > MAX_SHARED_CHARACTERS) throw new ConvexError(`Reed can take up to ${MAX_SHARED_CHARACTERS.toLocaleString('en-US')} characters at once.`);
    return await startTurn(ctx, await requireViewerProfile(ctx), { ...args, source: 'shared' });
  },
});

export async function startTurn(ctx: MutationCtx, profile: Doc<'profiles'>, args: {
  context?: Doc<'reedMessages'>['context'];
  attachments?: Array<{ storageId: Id<'_storage'> }>;
  clientNonce?: string;
  clientNow?: number;
  clientTimeZone?: string;
  content: string;
  source: 'quick-action' | 'typed' | 'voice' | 'shared';
  replyMode?: 'fast' | 'thinking';
  quoteId?: Id<'reedMessages'>;
}) {
  const content = args.content.trim();
  const attachments = args.attachments ?? [];
  if (!content && attachments.length === 0) throw new ConvexError('Message cannot be empty.');
  if (attachments.length > MAX_REED_IMAGE_ATTACHMENTS) {
    throw new ConvexError(`Reed can read up to ${MAX_REED_IMAGE_ATTACHMENTS} images per message.`);
  }

  const now = Date.now();
  const attachmentMetadata = await validateImageAttachments(ctx, attachments);

  if (args.clientNonce) {
    const existing = await ctx.db
      .query('reedMessages')
      .withIndex('by_profile_id_and_client_nonce', q => q.eq('profileId', profile._id).eq('clientNonce', args.clientNonce))
      .unique();
    if (existing) return { threadId: existing.threadId, userMessageId: existing._id, assistantMessageId: null };
  }

  await validateReedMessageContext(ctx, profile._id, args.context);
  const thread = await getOrCreateActiveThread(ctx, profile._id, now);
  const priorLastMessageAt = thread.lastMessageAt ?? null;
  const chapterId = await assignMessageChapter(ctx, thread, now);
  const { state, recentTurnCount } = classifyReentry(priorLastMessageAt, now);
  const quoted = args.quoteId ? await ctx.db.get(args.quoteId) : null;
  const quote = quoted && quoted.profileId === profile._id && quoted.status === 'sent' && quoted.content.trim()
    ? { messageId: quoted._id, role: quoted.role, excerpt: quoteExcerpt(quoted.content) }
    : null;
  const userMessageContent = content || `Attached ${attachments.length} image${attachments.length === 1 ? '' : 's'}`;

  const userMessageId = await ctx.db.insert('reedMessages', {
    chapterId,
    ...(args.context ? { context: args.context } : {}),
    threadId: thread._id,
    profileId: profile._id,
    role: 'user',
    content: userMessageContent,
    source: args.source,
    status: 'sent',
    createdAt: now,
    completedAt: now,
    clientNonce: args.clientNonce,
    ...(quote ? { quote } : {}),
  });
  for (let index = 0; index < attachments.length; index += 1) {
    await ctx.db.insert('reedMessageAttachments', {
      messageId: userMessageId,
      threadId: thread._id,
      profileId: profile._id,
      storageId: attachments[index].storageId,
      mediaType: 'image/jpeg',
      kind: 'image',
      status: 'pending',
      sortOrder: index,
      size: attachmentMetadata[index]?.size,
      createdAt: now,
      updatedAt: now,
    });
  }

  await ctx.db.patch(thread._id, { updatedAt: now, lastMessageAt: now });
  await recordUserReply(ctx, profile._id, now);

  // The composer never waits for Reed. A reply already running takes this message in while it
  // thinks, or, once it is writing, a follow-up reply answers it.
  if (await pendingReply(ctx, thread._id, now)) return { threadId: thread._id, userMessageId, assistantMessageId: null };

  const replyMode = args.replyMode ?? 'fast';
  const assistantMessageId = await insertReply(ctx, { thread, chapterId, answersFrom: now, createdAt: now + 1, replyMode });
  // Wait out a burst: messages sent in the next moment are answered together.
  await scheduleReply(ctx, {
    assistantMessageId,
    attempt: 1,
    clientNow: args.clientNow ?? now,
    clientTimeZone: args.clientTimeZone,
    priorLastMessageAt,
    recentTurnCount,
    reentryState: state,
    threadId: thread._id,
    userMessageId,
  } satisfies ReplyArgs, replySurface({ context: args.context, source: args.source }), replyMode, BURST_WINDOW_MS);

  return { threadId: thread._id, userMessageId, assistantMessageId };
}

export const retryAssistantMessage = mutation({
  args: {
    assistantMessageId: v.id('reedMessages'),
    clientNow: v.optional(v.number()),
    clientTimeZone: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const assistantMessage = await ctx.db.get(args.assistantMessageId);
    if (!assistantMessage || assistantMessage.profileId !== profile._id || assistantMessage.role !== 'assistant') {
      throw new ConvexError('Reed response not found.');
    }
    if (assistantMessage.status === 'pending') {
      return { assistantMessageId: assistantMessage._id, status: 'pending' as const };
    }
    if (assistantMessage.status !== 'failed') {
      throw new ConvexError('Only failed Reed responses can be retried.');
    }
    // One reply at a time per thread; the running one may already be answering these messages.
    if (await pendingReply(ctx, assistantMessage.threadId)) throw new ConvexError('Reed is still replying. Try again once he has.');

    const previousMessages = (await ctx.db
      .query('reedMessages')
      .withIndex('by_thread_id_and_created_at', q =>
        q.eq('threadId', assistantMessage.threadId).lt('createdAt', assistantMessage.createdAt),
      )
      .order('desc')
      .take(20)).filter(message => !isInternalArtifactMessage(message));
    // A reply knows the messages it answers; replies from before batches answered the latest one before them.
    const answered = assistantMessage.answersThrough === undefined ? null : await ctx.db.query('reedMessages')
      .withIndex('by_thread_id_and_created_at', q => q.eq('threadId', assistantMessage.threadId).eq('createdAt', assistantMessage.answersThrough!))
      .first();
    const userMessage = answered?.role === 'user' ? answered : previousMessages.find(message => message.role === 'user');
    if (!userMessage) throw new ConvexError('Original user message is missing.');
    const priorMessage = previousMessages.find(message => message._id !== userMessage._id && message.status === 'sent');
    const now = Date.now();
    const priorLastMessageAt = priorMessage?.completedAt ?? priorMessage?.createdAt ?? null;
    const { state, recentTurnCount } = classifyReentry(priorLastMessageAt, now);

    const attempt = (assistantMessage.attempt ?? 1) + 1;
    await ctx.db.patch(assistantMessage._id, {
      content: '',
      status: 'pending',
      attempt,
      // The new attempt runs now; it lands at the end of the chat when it is done.
      createdAt: Math.max(assistantMessage.createdAt, now),
      answersFrom: assistantMessage.answersFrom ?? userMessage.createdAt,
      answersThrough: assistantMessage.answersThrough ?? userMessage.createdAt,
      completedAt: undefined,
      replyRecovery: undefined,
      // The retry runs in the mode the person chose; whether it needs more thought is decided afresh.
      replyEscalated: undefined,
      error: undefined,
      widget: undefined,
      ui: undefined,
      replies: undefined,
    });

    await scheduleReply(ctx, {
      assistantMessageId: assistantMessage._id,
      attempt,
      clientNow: args.clientNow ?? now,
      clientTimeZone: args.clientTimeZone,
      priorLastMessageAt,
      recentTurnCount,
      reentryState: state,
      threadId: assistantMessage.threadId,
      userMessageId: userMessage._id,
    }, replySurface(userMessage), assistantMessage.replyMode ?? 'fast');

    return { assistantMessageId: assistantMessage._id, status: 'pending' as const };
  },
});

export const loadAssistantContext = internalQuery({
  args: {
    assistantMessageId: v.id('reedMessages'),
    clientNow: v.number(),
    clientTimeZone: v.optional(v.string()),
    priorLastMessageAt: v.union(v.number(), v.null()),
    recentTurnCount: v.number(),
    reentryState: reentryStateValidator,
    threadId: v.id('reedThreads'),
    /** The latest message the reply answers. */
    userMessageId: v.id('reedMessages'),
    /** Every message the reply answers, oldest first (from `beginReply`). History ends before the first. */
    batchMessageIds: v.optional(v.array(v.id('reedMessages'))),
    /** Where the anchored history starts (from `beginReply`). */
    historyFrom: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<{
    clientNow: number;
    clientTimeZone?: string;
    priorLastMessageAt: number | null;
    reentryState: 'hot' | 'warm' | 'cold';
    thread: Doc<'reedThreads'>;
    profile: Doc<'profiles'>;
    userMessage: Doc<'reedMessages'>;
    assistantMessage: Doc<'reedMessages'>;
    prompt: { _id: Id<'reedPromptVersions'> | null; key: string; content: string; contentHash: string; version: number };
    imageObservations: Array<{ attachmentId: Id<'reedMessageAttachments'>; narrative: string; imageKind: string | null; extracted: string | null; sortOrder: number; status: 'analyzed' | 'failed' }>;
    appTimeline: ReedAppTimelineEvent[];
    currentAppState: string;
    messageContext: string | null;
    journeySummary: string | null;
    recentMessages: Array<ReturnType<typeof toEngineMessage>>;
    recentReactionSignals: Array<{ reaction: string; excerpt: string }>;
    reactionAllowed: boolean;
    widgetChoices: { sessions: Array<{ sessionId: Id<'liveSessions'>; endedAt: number }>; presets: Array<{ key: string; label: string }> };
  }> => {
    const thread = await ctx.db.get(args.threadId);
    const userMessage = await ctx.db.get(args.userMessageId);
    const assistantMessage = await ctx.db.get(args.assistantMessageId);
    if (!thread || !userMessage || !assistantMessage) throw new ConvexError('Reed assistant context is incomplete.');

    const profile = await ctx.db.get(thread.profileId);
    if (!profile) throw new ConvexError('Reed profile is missing.');

    const journey: Doc<'reedJourneySnapshots'> | null = await ctx.runQuery(internal.reedJourney.latestForProfile, { profileId: thread.profileId });
    const promptVersion = await ctx.db
      .query('reedPromptVersions')
      .withIndex('by_key_and_status', q => q.eq('key', DEFAULT_PROMPT_KEY).eq('status', 'active'))
      .order('desc')
      .first();
    const batch = (await Promise.all((args.batchMessageIds ?? [userMessage._id]).map(id => ctx.db.get(id))))
      .filter((row): row is Doc<'reedMessages'> => Boolean(row && row.threadId === thread._id && row.role === 'user'));
    const historyBefore = batch[0]?.createdAt ?? userMessage.createdAt;
    const recentMessages = await loadRecentMessages(ctx, thread._id, { before: historyBefore, from: args.historyFrom, limit: args.recentTurnCount });
    const recentUserTurns = (await ctx.db.query('reedMessages')
      .withIndex('by_thread_id_and_created_at', q => q.eq('threadId', thread._id).lt('createdAt', userMessage.createdAt))
      .order('desc').take(12)).filter(row => row.role === 'user').reverse();
    // Include fresh feedback on older, compacted messages in the next turn too.
    const previousUserAt = recentUserTurns.at(-1)?.createdAt ?? 0;
    const recentReactionSignals = (await ctx.db.query('reedMessages')
      .withIndex('by_thread_id_and_reaction_updated_at', q => q.eq('threadId', thread._id).gt('reactionUpdatedAt', previousUserAt))
      .order('desc').take(10)).filter(row => row.role === 'assistant' && row.reaction && !recentMessages.some(recent => recent._id === row._id));
    const reactionAllowed = canReedReact(recentUserTurns);
    // Photos across the whole batch, numbered in the order they were sent.
    const imageObservations = (await Promise.all(batch.map(row => loadImageObservations(ctx, row._id)))).flat()
      .map((observation, index) => ({ ...observation, sortOrder: index }));
    const appTimeline = await loadRecentAppTimeline(ctx, thread.profileId, args.clientNow);
    const presets = await ctx.db.query('quickLogPresets')
      .withIndex('by_enabled_and_sort_order', q => q.eq('isEnabled', true)).take(30);

    return {
      clientNow: args.clientNow,
      clientTimeZone: await loadProfileTimeZone(ctx, profile._id),
      priorLastMessageAt: args.priorLastMessageAt,
      reentryState: args.reentryState,
      thread,
      profile,
      userMessage,
      assistantMessage,
      prompt: promptVersion ?? {
        _id: null,
        key: DEFAULT_PROMPT_KEY,
        content: DEFAULT_REED_SYSTEM_PROMPT,
        contentHash: simpleHash(DEFAULT_REED_SYSTEM_PROMPT),
        version: 0,
      },
      imageObservations,
      appTimeline: appTimeline.events,
      currentAppState: appTimeline.currentState,
      messageContext: await reedMessageContextLine(ctx, profile._id, userMessage.context),
      journeySummary: journey?.renderedContext ?? null,
      recentMessages: await Promise.all(recentMessages.map(async message => toEngineMessage(message, await photoLines(ctx, message)))),
      recentReactionSignals: recentReactionSignals.map(row => ({ reaction: row.reaction ?? '', excerpt: row.content.replace(/\s+/g, ' ').slice(0, 80) })),
      reactionAllowed,
      widgetChoices: { sessions: appTimeline.widgetSessions, presets: presets.map(preset => ({ key: preset.key, label: preset.label })) },
    };
  },
});

export const completeAssistantMessage = internalMutation({
  args: {
    assistantMessageId: v.id('reedMessages'),
    attempt: v.number(),
    content: v.string(),
    reaction: v.optional(messageReactionValidator),
    completedAt: v.number(),
    threadId: v.id('reedThreads'),
    userMessageId: v.optional(v.id('reedMessages')),
    /** The reply's second and third bubbles, if the voice split it. `content` is the first. */
    moreBubbles: v.optional(v.array(v.string())),
    // Model-chosen fields are untrusted; sanitize them transactionally before persistence.
    widget: v.optional(v.any()),
    ui: v.optional(v.any()),
    replies: v.optional(v.any()),
    // What the turn wants to change. Applied here, with the message, or not at all.
    effects: turnEffectsValidator,
    evalMeta: v.optional(evalMetaValidator),
  },
  returns: v.object({ status: v.union(v.literal('completed'), v.literal('stale')), widgetKind: v.union(v.string(), v.null()), replyCount: v.number(), hasUi: v.boolean(), proposalError: v.union(v.string(), v.null()) }),
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.assistantMessageId);
    const thread = await ctx.db.get(args.threadId);
    if (!message || message.role !== 'assistant' || message.threadId !== args.threadId || message.profileId !== thread?.profileId) {
      throw new ConvexError('Assistant message not found in thread.');
    }
    // A reply already sent, failed, or handed to a newer attempt keeps what it has.
    if (message.status !== 'pending' || (message.attempt ?? 1) !== args.attempt) {
      return { status: 'stale' as const, widgetKind: message.widget?.kind ?? null, replyCount: message.replies?.length ?? 0, hasUi: Boolean(message.ui), proposalError: null };
    }
    const user = args.userMessageId ? await ctx.db.get(args.userMessageId) : null;
    const ownUser = user && user.role === 'user' && user.profileId === message.profileId && user.threadId === message.threadId ? user : null;
    const applied = await applyTurnEffects(ctx, { profileId: message.profileId, threadId: message.threadId, user: ownUser, assistant: message }, args.effects);
    // An activity card points at the evidence just saved; without any, there is no card.
    const activityCard = isRecord(args.widget) && args.widget.kind === 'activity_evidence' ? { kind: 'activity_evidence', evidenceIds: applied.evidenceIds } : null;
    // Likewise a probe card points at the probe just saved.
    const probeCard = isRecord(args.widget) && args.widget.kind === 'probe' ? { kind: 'probe', probeId: applied.probeId } : null;
    // And a commitment card points at the commitment just proposed.
    const commitmentCard = isRecord(args.widget) && args.widget.kind === 'commitment' ? { kind: 'commitment', commitmentId: applied.commitmentId } : null;
    const presentation = await sanitizeMessagePresentation(ctx, message.profileId, { widget: applied.widget ?? activityCard ?? probeCard ?? commitmentCard ?? args.widget, replies: args.replies }, args.content, { evidenceIds: applied.evidenceIds, probeId: applied.probeId, commitmentId: applied.commitmentId });
    const ui = sanitizeReedUi(args.ui) ?? undefined;
    // The reply described a proposal that could not be saved; say so instead of pointing at nothing.
    const bubbles = [args.content, ...(args.moreBubbles ?? [])].map(text => text.trim()).filter(Boolean).slice(0, MAX_BUBBLES);
    if (!bubbles.length) bubbles.push(args.content);
    if (applied.proposalError) bubbles[bubbles.length - 1] += `\n\n(That didn't save on my side: ${applied.proposalError.toLowerCase()} Ask me again and I'll redo it.)`;
    // The reply moves to where it ended, after a holding line or anything they added meanwhile.
    // Later bubbles follow it a millisecond apart; the card and reply chips go under the last one.
    const lastAt = args.completedAt + bubbles.length - 1;
    const presented = { widget: presentation.widget, ui, replies: presentation.replies };
    await ctx.db.patch(args.assistantMessageId, {
      content: bubbles[0],
      status: 'sent',
      createdAt: Math.max(message.createdAt, args.completedAt),
      completedAt: args.completedAt,
      replyRecovery: undefined,
      replyStage: undefined,
      replyActivity: undefined,
      holdingSentAt: undefined,
      answersFrom: undefined,
      answersThrough: undefined,
      ...(bubbles.length === 1 ? presented : { widget: undefined, ui: undefined, replies: undefined }),
      ...(args.evalMeta ? { evalMeta: args.evalMeta } : {}),
    });
    for (let index = 1; index < bubbles.length; index += 1) {
      const at = args.completedAt + index;
      await ctx.db.insert('reedMessages', {
        ...(message.chapterId ? { chapterId: message.chapterId } : {}),
        threadId: message.threadId,
        profileId: message.profileId,
        role: 'assistant',
        content: bubbles[index],
        source: 'system',
        status: 'sent',
        createdAt: at,
        completedAt: at,
        replyOf: message._id,
        ...(index === bubbles.length - 1 ? stripUndefined(presented) : {}),
      });
    }
    await ctx.db.patch(args.threadId, {
      updatedAt: lastAt,
      lastMessageAt: lastAt,
      ...(args.effects.activeContext ? { activeContext: isActiveContextEmpty(args.effects.activeContext) ? undefined : args.effects.activeContext } : {}),
    });

    if (args.reaction && ownUser) {
      const turns = (await ctx.db.query('reedMessages')
        .withIndex('by_thread_id_and_created_at', q => q.eq('threadId', message.threadId).lt('createdAt', ownUser.createdAt))
        .order('desc').take(12)).filter(row => row.role === 'user').reverse();
      if (canReedReact(turns)) await ctx.db.patch(ownUser._id, { reaction: args.reaction });
    }

    // Once this day's talk has gone quiet, Reed writes it up in his journal. Later messages
    // schedule a later write; the earlier one sees them and stands down.
    await ctx.scheduler.runAfter(JOURNAL_AFTER_MS, internal.reedMemory.writeJournalDay, { profileId: message.profileId, afterMessageAt: lastAt });
    await answerByNotification(ctx, message, bubbles.join('\n\n'));
    // They wrote while this was being written: answer that next.
    await startFollowUp(ctx, message.threadId, lastAt, message.replyMode);
    return { status: 'completed' as const, widgetKind: presentation.widget?.kind ?? null, replyCount: presentation.replies?.length ?? 0, hasUi: Boolean(ui), proposalError: applied.proposalError ?? null };
  },
});

export const createBackgroundMessage = internalMutation({
  args: {
    clientNonce: v.optional(v.string()),
    content: v.string(),
    createdAt: v.number(),
    profileId: v.id('profiles'),
    // Outbound payloads carry ids as strings; unknown or foreign ids are dropped, not rejected.
    relatedSessionId: v.optional(v.string()),
    widget: v.optional(v.any()),
    ui: v.optional(v.any()),
    replies: v.optional(v.any()),
  },
  returns: v.object({
    messageId: v.id('reedMessages'),
    threadId: v.id('reedThreads'),
  }),
  handler: async (ctx, args) => await insertBackgroundMessage(ctx, args),
});

/** A message from Reed that doesn't answer anything: a job result, a check-in, a note after a workout. */
export async function insertBackgroundMessage(ctx: MutationCtx, args: {
  clientNonce?: string;
  content: string;
  createdAt: number;
  profileId: Id<'profiles'>;
  relatedSessionId?: string;
  widget?: unknown;
  ui?: unknown;
  replies?: unknown;
  evalMeta?: EvalMeta;
}) {
  const content = args.content.trim();
  if (!content) throw new ConvexError('Background Reed message cannot be empty.');
  if (content.length > 8000) throw new ConvexError('Background Reed message is too long.');

  const profile = await ctx.db.get(args.profileId);
  if (!profile) throw new ConvexError('Profile not found.');

  // Outbound and jobs retry the action after the insert has already committed. The nonce is the send.
  if (args.clientNonce) {
    const existing = await ctx.db
      .query('reedMessages')
      .withIndex('by_profile_id_and_client_nonce', q => q.eq('profileId', args.profileId).eq('clientNonce', args.clientNonce))
      .unique();
    if (existing) return { messageId: existing._id, threadId: existing.threadId };
  }

  const thread = await getOrCreateActiveThread(ctx, args.profileId, args.createdAt);
  const chapterId = await assignMessageChapter(ctx, thread, args.createdAt);
  const relatedSessionId = await resolveOwnedSessionId(ctx, args.profileId, args.relatedSessionId);
  const presentation = await sanitizeMessagePresentation(ctx, args.profileId, {
    widget: relatedSessionId ? { kind: 'session_summary', sessionId: relatedSessionId } : args.widget,
    replies: args.replies,
  }, content);
  const messageId = await ctx.db.insert('reedMessages', {
    chapterId,
    threadId: thread._id,
    profileId: args.profileId,
    role: 'assistant',
    content,
    source: 'background_coach',
    status: 'sent',
    createdAt: args.createdAt,
    completedAt: args.createdAt,
    clientNonce: args.clientNonce,
    ...(relatedSessionId ? { relatedSessionId } : {}),
    ...presentation,
    ...(sanitizeReedUi(args.ui) ? { ui: sanitizeReedUi(args.ui) } : {}),
    ...(args.evalMeta ? { evalMeta: args.evalMeta } : {}),
  });

  await ctx.db.patch(thread._id, {
    lastMessageAt: args.createdAt,
    updatedAt: args.createdAt,
  });

  return { messageId, threadId: thread._id };
}

/** Push retry state on the same pending row; never insert pretend assistant replies. */
export const markAssistantRecovery = internalMutation({
  args: {
    assistantMessageId: v.id('reedMessages'),
    threadId: v.id('reedThreads'),
    phase: v.union(v.literal('retrying'), v.literal('backup')),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.assistantMessageId);
    const thread = await ctx.db.get(args.threadId);
    if (!message || message.role !== 'assistant' || message.threadId !== args.threadId || message.profileId !== thread?.profileId) {
      throw new ConvexError('Assistant message not found in thread.');
    }
    if (message.status === 'pending') await ctx.db.patch(message._id, { replyRecovery: args.phase });
    return null;
  },
});

export const failAssistantMessage = internalMutation({
  args: {
    assistantMessageId: v.id('reedMessages'),
    /** The run that failed. Omitted by tools that fail whatever run is pending. */
    attempt: v.optional(v.number()),
    error: v.string(),
    failedAt: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.assistantMessageId);
    if (!message || message.role !== 'assistant') throw new ConvexError('Assistant message not found.');
    if (message.status !== 'pending' || (args.attempt !== undefined && (message.attempt ?? 1) !== args.attempt)) return null;
    await failReply(ctx, message, args.error, args.failedAt);
    return null;
  },
});

/** Scheduled with every reply: fails it if its run never finished, so the chat isn't stuck. */
export const expireAssistantReply = internalMutation({
  args: { assistantMessageId: v.id('reedMessages'), attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.assistantMessageId);
    if (!message || message.status !== 'pending' || (message.attempt ?? 1) !== args.attempt) return null;
    await failReply(ctx, message, 'The reply did not finish in time.', Date.now());
    return null;
  },
});

/** A photo of this person by id, for a second look. Null for anyone else's. */
export const loadOwnPhoto = internalQuery({
  args: { profileId: v.id('profiles'), attachmentId: v.string() },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId('reedMessageAttachments', args.attachmentId);
    const attachment = id ? await ctx.db.get(id) : null;
    return attachment && attachment.profileId === args.profileId ? { storageId: attachment.storageId, mediaType: attachment.mediaType } : null;
  },
});

export const loadPendingImageAttachments = internalQuery({
  args: { messageId: v.id('reedMessages') },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.messageId);
    if (!message) throw new ConvexError('Message not found.');
    const attachments = await ctx.db
      .query('reedMessageAttachments')
      .withIndex('by_message_id_and_sort_order', q => q.eq('messageId', args.messageId))
      .order('asc')
      .take(MAX_REED_IMAGE_ATTACHMENTS);

    const pending = [];
    for (const attachment of attachments) {
      const existing = await ctx.db
        .query('reedImageAnalyses')
        .withIndex('by_attachment_id', q => q.eq('attachmentId', attachment._id))
        .unique();
      if (!existing && attachment.status === 'pending') {
        pending.push(attachment);
      }
    }

    return pending;
  },
});

export const saveImageAnalysis = internalMutation({
  args: {
    attachmentId: v.id('reedMessageAttachments'),
    error: v.optional(v.string()),
    modelName: v.string(),
    modelProvider: v.string(),
    narrative: v.string(),
    status: v.union(v.literal('analyzed'), v.literal('failed')),
    imageKind: v.optional(v.string()),
    extracted: v.optional(v.string()),
    sensitive: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const attachment = await ctx.db.get(args.attachmentId);
    if (!attachment) throw new ConvexError('Attachment not found.');

    const now = Date.now();
    const existing = await ctx.db
      .query('reedImageAnalyses')
      .withIndex('by_attachment_id', q => q.eq('attachmentId', attachment._id))
      .unique();

    if (existing) {
      await ctx.db.patch(existing._id, {
        status: args.status,
        narrative: args.narrative,
        imageKind: args.imageKind,
        extracted: args.extracted,
        sensitive: args.sensitive,
        modelProvider: args.modelProvider,
        modelName: args.modelName,
        error: args.error,
        updatedAt: now,
      });
      await ctx.db.patch(attachment._id, { status: args.status, updatedAt: now });
      return existing._id;
    }

    const analysisId = await ctx.db.insert('reedImageAnalyses', {
      attachmentId: attachment._id,
      messageId: attachment.messageId,
      profileId: attachment.profileId,
      status: args.status,
      narrative: args.narrative,
      imageKind: args.imageKind,
      extracted: args.extracted,
      sensitive: args.sensitive,
      modelProvider: args.modelProvider,
      modelName: args.modelName,
      error: args.error,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.patch(attachment._id, { status: args.status, updatedAt: now });
    return analysisId;
  },
});

export const loadPromptByKey = internalQuery({
  args: { key: v.string() },
  handler: async (ctx, args): Promise<{ _id: Id<'reedPromptVersions'>; key: string; content: string; contentHash: string; version: number } | null> => {
    return await ctx.db
      .query('reedPromptVersions')
      .withIndex('by_key_and_status', q => q.eq('key', args.key).eq('status', 'active'))
      .order('desc')
      .first();
  },
});

export async function getActiveThread(ctx: QueryCtx | MutationCtx, profileId: Id<'profiles'>) {
  return await ctx.db
    .query('reedThreads')
    .withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId).eq('status', 'active'))
    .unique();
}

export async function getOrCreateActiveThread(ctx: MutationCtx, profileId: Id<'profiles'>, now: number) {
  const existing = await getActiveThread(ctx, profileId);
  if (existing) return existing;
  const threadId = await ctx.db.insert('reedThreads', { profileId, status: 'active', createdAt: now, updatedAt: now });
  const created = await ctx.db.get(threadId);
  if (!created) throw new ConvexError('Could not create Reed thread.');
  return created;
}



function hasCoachStateTrigger(text: string) {
  return /\b(avoid|avoiding|skipped|skip|quit|quitting|lazy|laziness|stuck|plateau|not progressing|no progress|no results|unmotivated|motivation|depressed|depression|burned out|burnt out|overwhelmed|tired|exhausted|injury|injured|pain|hurts|hurt|sore|rejected|crush|failed|failure|you'?re not helping|not helping|doesn'?t work|didn'?t work|angry|frustrated|frustration|hate this|can'?t be arsed)\b/i.test(text);
}


async function resolveOwnedSessionId(ctx: MutationCtx, profileId: Id<'profiles'>, rawSessionId: string | undefined) {
  if (!rawSessionId) return null;
  const sessionId = ctx.db.normalizeId('liveSessions', rawSessionId);
  if (!sessionId) return null;
  const session = await ctx.db.get(sessionId);
  return session && session.profileId === profileId ? sessionId : null;
}

function stripUndefined<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as Partial<T>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function sanitizeMessagePresentation(ctx: MutationCtx, profileId: Id<'profiles'>, value: { widget?: unknown; replies?: unknown }, content: string, saved: { evidenceIds?: readonly string[]; probeId?: string | null; commitmentId?: string | null } = {}) {
  const widget = value.widget && typeof value.widget === 'object' ? value.widget as Record<string, unknown> : null;
  const rawId = widget?.kind === 'session_summary' && typeof widget.sessionId === 'string' ? widget.sessionId : null;
  const sessionId = rawId ? ctx.db.normalizeId('liveSessions', rawId) : null;
  const session = sessionId ? await ctx.db.get(sessionId) : null;
  const planId = widget?.kind === 'plan' && typeof widget.plannedSessionId === 'string' ? ctx.db.normalizeId('plannedSessions', widget.plannedSessionId) : null;
  const plan = planId ? await ctx.db.get(planId) : null;
  const actionId = widget?.kind === 'session_change' && typeof widget.actionId === 'string' ? ctx.db.normalizeId('reedSessionActions', widget.actionId) : null;
  const action = actionId ? await ctx.db.get(actionId) : null;
  const presets = widget?.kind === 'quick_log' ? await ctx.db.query('quickLogPresets')
    .withIndex('by_enabled_and_sort_order', q => q.eq('isEnabled', true)).take(100) : [];
  return sanitizeReedPresentation(value, { profileId, session, plan, action, enabledPresetKeys: presets.map(preset => preset.key), evidenceIds: saved.evidenceIds ?? [], probeId: saved.probeId ?? null, commitmentId: saved.commitmentId ?? null }, content);
}

const RELATED_SESSION_EXERCISE_SCAN_LIMIT = 100;

async function attachRelatedSessions<T extends Doc<'reedMessages'>>(ctx: QueryCtx, profileId: Id<'profiles'>, messages: T[]) {
  return await Promise.all(messages.map(async message => {
    if (!message.relatedSessionId) return { ...message, relatedSession: null };

    const session = await ctx.db.get(message.relatedSessionId);
    if (!session || session.profileId !== profileId || session.status !== 'ended') {
      return { ...message, relatedSession: null };
    }

    const exercises = await ctx.db
      .query('liveSessionExercises')
      .withIndex('by_session_id_and_position', q => q.eq('sessionId', session._id))
      .take(RELATED_SESSION_EXERCISE_SCAN_LIMIT);

    return {
      ...message,
      relatedSession: {
        endedAt: session.endedAt ?? session.startedAt,
        manualDurationSeconds: session.manualDurationSeconds,
        exerciseCount: exercises.length,
        sessionId: session._id,
        startedAt: session.startedAt,
      },
    };
  }));
}

async function attachMessageImages(ctx: QueryCtx, rows: Doc<'reedMessages'>[]) {
  return await Promise.all(rows.map(async ({ evalMeta: _evalMeta, ...message }) => {
    const attachments = await ctx.db
      .query('reedMessageAttachments')
      .withIndex('by_message_id_and_sort_order', q => q.eq('messageId', message._id))
      .order('asc')
      .take(MAX_REED_IMAGE_ATTACHMENTS);

    if (attachments.length === 0) {
      return { ...message, attachments: [] };
    }

    const images = (await Promise.all(attachments.map(async attachment => {
      const url = await ctx.storage.getUrl(attachment.storageId);
      return url ? {
        _id: attachment._id,
        height: null,
        mediaType: attachment.mediaType,
        sortOrder: attachment.sortOrder,
        status: attachment.status,
        url,
        width: null,
      } : null;
    }))).filter(image => image !== null);

    return { ...message, attachments: images };
  }));
}

async function validateImageAttachments(ctx: MutationCtx, attachments: Array<{ storageId: Id<'_storage'> }>) {
  const seenStorageIds = new Set<string>();
  const metadataRows: StorageMetadata[] = [];

  for (const attachment of attachments) {
    if (seenStorageIds.has(attachment.storageId)) {
      throw new ConvexError('Duplicate image attachment.');
    }
    seenStorageIds.add(attachment.storageId);

    const metadata = await ctx.db.system.get(attachment.storageId) as StorageMetadata | null;
    if (!metadata) throw new ConvexError('Image upload was not found.');
    if (metadata.contentType !== 'image/jpeg') {
      throw new ConvexError('Reed image uploads must be JPEG files.');
    }
    if (metadata.size > MAX_REED_IMAGE_BYTES) {
      throw new ConvexError('Reed image uploads must be 8 MB or smaller after compression.');
    }

    metadataRows.push(metadata);
  }

  return metadataRows;
}

async function loadImageObservations(ctx: QueryCtx, messageId: Id<'reedMessages'>) {
  const attachments = await ctx.db
    .query('reedMessageAttachments')
    .withIndex('by_message_id_and_sort_order', q => q.eq('messageId', messageId))
    .order('asc')
    .take(MAX_REED_IMAGE_ATTACHMENTS);

  const observations = [];
  for (const attachment of attachments) {
    const analysis = await ctx.db
      .query('reedImageAnalyses')
      .withIndex('by_attachment_id', q => q.eq('attachmentId', attachment._id))
      .unique();
    if (!analysis) continue;
    observations.push({
      attachmentId: attachment._id,
      narrative: analysis.narrative,
      imageKind: analysis.imageKind ?? null,
      extracted: analysis.extracted ?? null,
      sortOrder: attachment.sortOrder,
      status: analysis.status,
    });
  }

  return observations;
}

/** How many ended workouts the app timeline shows, with their notes; the state summary skips their notes. */
export const TIMELINE_ENDED_SESSIONS = 3;

export async function loadRecentAppTimeline(ctx: QueryCtx, profileId: Id<'profiles'>, now: number): Promise<{
  currentState: string;
  events: ReedAppTimelineEvent[];
  widgetSessions: Array<{ sessionId: Id<'liveSessions'>; endedAt: number }>;
}> {
  const events: ReedAppTimelineEvent[] = [];
  const activeSession = await ctx.db
    .query('liveSessions')
    .withIndex('by_profile_id_and_status', q => q.eq('profileId', profileId).eq('status', 'active'))
    .unique();
  const endedSessions = await ctx.db
    .query('liveSessions')
    .withIndex('by_profile_id_and_status_and_started_at', q => q.eq('profileId', profileId).eq('status', 'ended'))
    .order('desc')
    .take(TIMELINE_ENDED_SESSIONS);

  if (activeSession) {
    const activeSummary = await summarizeSessionForTimeline(ctx, activeSession);
    events.push({
      at: activeSession.startedAt,
      summary: `Active workout started. ${activeSummary}`,
    });
  }

  for (const session of endedSessions) {
    const summary = await summarizeSessionForTimeline(ctx, session);
    events.push({
      at: session.startedAt,
      summary: `Workout started. ${summary}`,
    });
    const note = timelineNote(session.userNotes);
    events.push({
      at: session.endedAt ?? session.startedAt,
      summary: `Workout ended. ${summary}${note ? ` Their note: "${note}"` : ''}`,
    });
  }

  const latestEnded = endedSessions[0] ?? null;
  const currentState = activeSession
    ? `There is an active workout that started ${formatRelativeAge(now - activeSession.startedAt)} ago.`
    : latestEnded
      ? `No active workout. The latest logged workout ended ${formatRelativeAge(now - (latestEnded.endedAt ?? latestEnded.startedAt))} ago.`
      : 'No active workout and no ended workouts are recorded yet.';

  return {
    currentState,
    events: events.sort((left, right) => left.at - right.at),
    widgetSessions: endedSessions.map(session => ({ sessionId: session._id, endedAt: session.endedAt ?? session.startedAt })),
  };
}

const TIMELINE_NOTE_MAX = 160;

/** The person's own note on a workout, short enough for every turn's context. */
function timelineNote(value: string | undefined) {
  const note = value?.trim().replace(/\s+/g, ' ');
  if (!note) return null;
  return note.length > TIMELINE_NOTE_MAX ? `${note.slice(0, TIMELINE_NOTE_MAX - 3)}...` : note;
}

async function summarizeSessionForTimeline(ctx: QueryCtx, session: Doc<'liveSessions'>) {
  const exercises = await ctx.db
    .query('liveSessionExercises')
    .withIndex('by_session_id_and_position', q => q.eq('sessionId', session._id))
    .order('asc')
    .take(30);
  const logs = await ctx.db
    .query('activityLogs')
    .withIndex('by_session_id_and_set_number', q => q.eq('sessionId', session._id))
    .take(120);
  const duration = session.endedAt
    ? `Duration ${Math.max(1, Math.round(sessionDurationSeconds(session, session.endedAt) / 60))} min.`
    : 'Still in progress.';
  const exerciseNames = exercises.slice(0, 8).map(exercise => exercise.exerciseName);
  const exerciseSummary = exerciseNames.length > 0
    ? `Exercises: ${exerciseNames.join(', ')}${exercises.length > exerciseNames.length ? ', ...' : ''}.`
    : 'No exercises recorded.';
  return `${duration} ${logs.length} logged set${logs.length === 1 ? '' : 's'}. ${exerciseSummary}`;
}

/**
 * The conversation before this reply's messages. With an anchored start (`from`, kept by
 * `beginReply`) the window grows turn by turn and its beginning stays the same, so the prompt's
 * history repeats and caches; without one, the last `limit` rows.
 */
async function loadRecentMessages(ctx: QueryCtx, threadId: Id<'reedThreads'>, window: { before: number; from?: number; limit: number }) {
  const rows = window.from === undefined
    ? (await ctx.db.query('reedMessages')
      .withIndex('by_thread_id_and_created_at', q => q.eq('threadId', threadId).lt('createdAt', window.before))
      .order('desc')
      .take(window.limit)).reverse()
    : await ctx.db.query('reedMessages')
      .withIndex('by_thread_id_and_created_at', q => q.eq('threadId', threadId).gte('createdAt', window.from!).lt('createdAt', window.before))
      .take(HISTORY_MAX + 1);
  return rows.filter(message => message.status === 'sent' && !isInternalArtifactMessage(message));
}


export function classifyReentry(lastMessageAt: number | null, now: number) {
  if (!lastMessageAt) return { state: 'cold' as const, recentTurnCount: COLD_RECENT_MESSAGE_COUNT };
  const age = now - lastMessageAt;
  if (age <= HOT_AFTER_MS) return { state: 'hot' as const, recentTurnCount: HOT_RECENT_MESSAGE_COUNT };
  if (age <= WARM_AFTER_MS) return { state: 'warm' as const, recentTurnCount: WARM_RECENT_MESSAGE_COUNT };
  return { state: 'cold' as const, recentTurnCount: COLD_RECENT_MESSAGE_COUNT };
}

function formatRelativeAge(ageMs: number) {
  const minutes = Math.max(0, Math.round(ageMs / 60_000));
  if (minutes < 1) return 'less than a minute';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? '' : 's'}`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'}`;
}

export function isInternalArtifactMessage(message: Pick<Doc<'reedMessages'>, 'clientNonce' | 'content' | 'role' | 'source' | 'replyOf'>) {
  if (message.role !== 'assistant' || message.source !== 'system' || message.replyOf) return false;
  if (message.clientNonce?.endsWith(':context-primer')) return true;
  if (message.clientNonce?.endsWith(':image-observation')) return true;
  if (LEGACY_HOLDING_LINES.has(message.content)) return true;
  return message.content === 'Reed could not read this attached image clearly enough to use it as coaching context.';
}

// Placeholder lines the old engine posted before thinking ("give me a sec."). Older threads still
// contain them; they are not things Reed said.
const LEGACY_HOLDING_LINES = new Set([
  'ok, let me have a look.', 'leave it with me.', 'give me a sec.', 'hang on.', 'one sec.', 'on it.', 'let me check.', 'bear with me.',
  'digging into this.', 'right, working through it.', 'let me think about that properly.', 'just pulling something up.', 'give me a minute.',
  'ok. 🧠', 'thinking.', 'let me look at this.', 'hold on.', 'right. one sec.', 'this needs a second.', 'looking into it.',
  'got it. give me a minute.', 'ok, working through this now.', 'let me work something out.', '👀', 'ok. thinking. 😑',
  'leave it with me. one sec.', 'checking something.', "let me see what we've got here.", 'hold that thought.', '🫠 ok give me a sec.',
]);

/** One line per photo on an earlier message, so Reed still knows what was sent. */
export async function photoLines(ctx: QueryCtx, message: Doc<'reedMessages'>) {
  if (message.role !== 'user') return [];
  const attachments = await ctx.db.query('reedMessageAttachments').withIndex('by_message_id_and_sort_order', q => q.eq('messageId', message._id)).take(MAX_REED_IMAGE_ATTACHMENTS);
  const lines = [];
  for (const attachment of attachments) {
    const analysis = await ctx.db.query('reedImageAnalyses').withIndex('by_attachment_id', q => q.eq('attachmentId', attachment._id)).unique();
    const id = `photo-${attachment._id}`;
    if (!analysis || analysis.status !== 'analyzed') lines.push(`sent a photo ${id} that couldn't be read`);
    else if (analysis.sensitive) lines.push(`sent a ${analysis.imageKind === 'injury' ? 'photo of an injury' : 'progress photo'} ${id}`);
    else lines.push(`sent a photo ${id}: ${analysis.narrative.slice(0, 240)}`);
  }
  return lines;
}

/** A stored message as the engine's conversation history sees it. */
export function toEngineMessage(message: Doc<'reedMessages'>, photos: string[] = []) {
  const ui = sanitizeReedUi(message.ui);
  const attached = [
    ...photos,
    message.source === 'shared' ? 'shared with you from Settings' : null,
    ui ? `you showed: ${describeReedUi(ui)}` : null,
    message.widget ? `card: ${message.widget.kind.replace('_', ' ')}` : null,
  ].filter(Boolean).join('; ');
  return {
    role: message.role,
    content: withQuote(message.content, message.quote),
    at: message.createdAt,
    ...(message.reaction ? { reaction: message.reaction } : {}),
    ...(attached ? { attached } : {}),
  };
}

function simpleHash(value: string) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = Math.imul(31, hash) + value.charCodeAt(index) | 0;
  }
  return `h${(hash >>> 0).toString(16)}`;
}
