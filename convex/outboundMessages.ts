import { ConvexError, v, type ObjectType } from 'convex/values';
import { internal } from './_generated/api';
import { internalAction, internalMutation, type MutationCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { actionClaimIsLive } from './actionLease';
import { notificationKindValidator, type NotificationKind } from './notificationTypes';
import { captureBackendEvent } from './backendTelemetry';

const MAX_OUTBOUND_BATCH_SIZE = 20;

const outboundChannelsValidator = v.object({
  push: v.boolean(),
  reedChat: v.boolean(),
});

const outboundPriorityValidator = v.union(v.literal('high'), v.literal('low'), v.literal('normal'));
const outboundDataValidator = v.record(v.string(), v.string());

type ClaimedOutboundMessage = {
  body?: string;
  channels: {
    push: boolean;
    reedChat: boolean;
  };
  chatMessageText?: string;
  data: Record<string, string>;
  id: Id<'outboundMessages'>;
  kind: string;
  notificationKind?: NotificationKind;
  notificationIntentId?: Id<'notificationIntents'>;
  priority: 'high' | 'low' | 'normal';
  profileId: Id<'profiles'>;
  claimedAt: number;
  reedMessageId?: Id<'reedMessages'>;
  scheduledFor: number;
  source: string;
  title?: string;
};

const enqueueArgs = {
  body: v.optional(v.string()),
  channels: outboundChannelsValidator,
  chatMessageText: v.optional(v.string()),
  data: v.optional(outboundDataValidator),
  dedupeKey: v.string(),
  expiresAt: v.optional(v.number()),
  kind: v.string(),
  notificationKind: v.optional(notificationKindValidator),
  priority: outboundPriorityValidator,
  profileId: v.id('profiles'),
  scheduledFor: v.number(),
  source: v.string(),
  title: v.optional(v.string()),
};

export const enqueue = internalMutation({
  args: enqueueArgs,
  returns: v.id('outboundMessages'),
  handler: async (ctx, args) => await enqueueOutbound(ctx, args),
});

/** The body of `enqueue`, for mutations that enqueue inside their own transaction. */
export async function enqueueOutbound(ctx: MutationCtx, args: ObjectType<typeof enqueueArgs>) {
  assertOutboundMessage(args);

  const now = Date.now();
  const existing = await ctx.db
    .query('outboundMessages')
    .withIndex('by_profile_id_and_dedupe_key', q =>
      q.eq('profileId', args.profileId).eq('dedupeKey', args.dedupeKey),
    )
    .first();
  // A sent or in-flight row is the delivery. Inserting another one with the same key sends it twice.
  if (existing && (existing.status === 'sent' || existing.status === 'cancelled' || (existing.status === 'sending' && actionClaimIsLive(existing.claimedAt, now)))) {
    return existing._id;
  }
  const patch = {
    body: args.body?.trim(),
    channels: args.channels,
    chatMessageText: args.chatMessageText?.trim(),
    claimedAt: undefined,
    completedAt: undefined,
    data: args.data ?? {},
    expiresAt: args.expiresAt,
    failureReason: undefined,
    kind: args.kind.trim(),
    notificationKind: args.notificationKind,
    priority: args.priority,
    scheduledFor: args.scheduledFor,
    source: args.source.trim(),
    status: 'pending' as const,
    title: args.title?.trim(),
    updatedAt: now,
  };

  // reedMessageId and notificationIntentId stay. The chat may already have been posted before the row failed.
  if (existing) {
    await ctx.db.patch(existing._id, patch);
    return existing._id;
  }

  const outboundMessageId = await ctx.db.insert('outboundMessages', {
    ...patch,
    cancelledAt: undefined,
    createdAt: now,
    dedupeKey: args.dedupeKey,
    profileId: args.profileId,
  });
  return outboundMessageId;
}

export const cancel = internalMutation({
  args: {
    dedupeKey: v.string(),
    profileId: v.id('profiles'),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const message = await ctx.db
      .query('outboundMessages')
      .withIndex('by_profile_id_and_dedupe_key', q =>
        q.eq('profileId', args.profileId).eq('dedupeKey', args.dedupeKey),
      )
      .first();

    if (message && message.status === 'pending') {
      const now = Date.now();
      await ctx.db.patch(message._id, {
        cancelledAt: now,
        status: 'cancelled',
        updatedAt: now,
      });
    }

    return null;
  },
});

export const claimDue = internalMutation({
  args: {
    now: v.number(),
  },
  returns: v.array(v.object({
    body: v.optional(v.string()),
    channels: outboundChannelsValidator,
    chatMessageText: v.optional(v.string()),
    data: outboundDataValidator,
    id: v.id('outboundMessages'),
    kind: v.string(),
    notificationKind: v.optional(notificationKindValidator),
    claimedAt: v.number(),
    notificationIntentId: v.optional(v.id('notificationIntents')),
    priority: outboundPriorityValidator,
    profileId: v.id('profiles'),
    reedMessageId: v.optional(v.id('reedMessages')),
    scheduledFor: v.number(),
    source: v.string(),
    title: v.optional(v.string()),
  })),
  handler: async (ctx, args) => {
    const abandoned = (await ctx.db
      .query('outboundMessages')
      .withIndex('by_status_and_scheduled_for', q =>
        q.eq('status', 'sending').lte('scheduledFor', args.now),
      )
      .take(MAX_OUTBOUND_BATCH_SIZE))
      .filter(row => !actionClaimIsLive(row.claimedAt, args.now));
    const pending = abandoned.length >= MAX_OUTBOUND_BATCH_SIZE ? [] : await ctx.db
      .query('outboundMessages')
      .withIndex('by_status_and_scheduled_for', q =>
        q.eq('status', 'pending').lte('scheduledFor', args.now),
      )
      .take(MAX_OUTBOUND_BATCH_SIZE - abandoned.length);
    const rows = [...abandoned, ...pending];
    const claimed: ClaimedOutboundMessage[] = [];

    for (const row of rows) {
      if (row.expiresAt !== undefined && row.expiresAt <= args.now) {
        await ctx.db.patch(row._id, {
          completedAt: args.now,
          failureReason: 'expired',
          status: 'skipped',
          updatedAt: args.now,
        });
        continue;
      }

      if (!row.channels.push && !row.channels.reedChat) {
        await ctx.db.patch(row._id, {
          completedAt: args.now,
          failureReason: 'no_channels',
          status: 'skipped',
          updatedAt: args.now,
        });
        continue;
      }

      await ctx.db.patch(row._id, {
        claimedAt: args.now,
        status: 'sending',
        updatedAt: args.now,
      });
      claimed.push({
        body: row.body,
        channels: row.channels,
        chatMessageText: row.chatMessageText,
        data: row.data,
        claimedAt: args.now,
        id: row._id,
        kind: row.kind,
        notificationKind: row.notificationKind,
        notificationIntentId: row.notificationIntentId,
        priority: row.priority,
        profileId: row.profileId,
        reedMessageId: row.reedMessageId,
        scheduledFor: row.scheduledFor,
        source: row.source,
        title: row.title,
      });
    }

    return claimed;
  },
});

export const markSent = internalMutation({
  args: {
    claimedAt: v.number(),
    completedAt: v.number(),
    notificationIntentId: v.optional(v.id('notificationIntents')),
    outboundMessageId: v.id('outboundMessages'),
    reedMessageId: v.optional(v.id('reedMessages')),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.outboundMessageId);
    if (!message || message.status !== 'sending' || message.claimedAt !== args.claimedAt) return null;
    await ctx.db.patch(args.outboundMessageId, {
      completedAt: args.completedAt,
      notificationIntentId: args.notificationIntentId,
      reedMessageId: args.reedMessageId,
      status: 'sent',
      updatedAt: args.completedAt,
    });
    return null;
  },
});

export const markChatMaterialized = internalMutation({
  args: {
    claimedAt: v.number(),
    outboundMessageId: v.id('outboundMessages'),
    reedMessageId: v.id('reedMessages'),
    updatedAt: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.outboundMessageId);
    if (!message || message.status !== 'sending' || message.claimedAt !== args.claimedAt) return null;
    await ctx.db.patch(args.outboundMessageId, {
      reedMessageId: args.reedMessageId,
      updatedAt: args.updatedAt,
    });
    return null;
  },
});

export const markPushMaterialized = internalMutation({
  args: {
    claimedAt: v.number(),
    notificationIntentId: v.id('notificationIntents'),
    outboundMessageId: v.id('outboundMessages'),
    updatedAt: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.outboundMessageId);
    if (!message || message.status !== 'sending' || message.claimedAt !== args.claimedAt) return null;
    await ctx.db.patch(args.outboundMessageId, {
      notificationIntentId: args.notificationIntentId,
      updatedAt: args.updatedAt,
    });
    return null;
  },
});

export const markFailed = internalMutation({
  args: {
    claimedAt: v.number(),
    error: v.string(),
    failedAt: v.number(),
    outboundMessageId: v.id('outboundMessages'),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.outboundMessageId);
    if (!message || message.status !== 'sending' || message.claimedAt !== args.claimedAt) return null;
    await ctx.db.patch(args.outboundMessageId, {
      completedAt: args.failedAt,
      failureReason: args.error.slice(0, 500),
      status: 'failed',
      updatedAt: args.failedAt,
    });
    return null;
  },
});

export const sendDue = internalAction({
  args: {},
  returns: v.null(),
  handler: async ctx => {
    const due: ClaimedOutboundMessage[] = await ctx.runMutation(internal.outboundMessages.claimDue, {
      now: Date.now(),
    });
    await captureBackendEvent('outbound_worker_run', { claimed_count: due.length });

    for (const message of due) {
      try {
        let reedMessageId = message.reedMessageId;
        if (message.channels.reedChat) {
          if (!reedMessageId) {
            if (!message.chatMessageText) throw new Error('outbound_chat_message_missing');
            const saved: { messageId: Id<'reedMessages'> } = await ctx.runMutation(internal.reed.createBackgroundMessage, {
              clientNonce: `outbound:${message.id}`,
              content: message.chatMessageText,
              createdAt: Date.now(),
              profileId: message.profileId,
              relatedSessionId: message.data.sessionId,
            });
            reedMessageId = saved.messageId;
            await ctx.runMutation(internal.outboundMessages.markChatMaterialized, {
              claimedAt: message.claimedAt,
              outboundMessageId: message.id,
              reedMessageId,
              updatedAt: Date.now(),
            });
          }
        }

        let notificationIntentId = message.notificationIntentId;
        if (message.channels.push) {
          if (!notificationIntentId) {
            if (!message.title || !message.body) throw new Error('outbound_push_content_missing');
            if (!message.notificationKind) throw new Error('outbound_push_kind_missing');
            const data = {
              ...message.data,
              outboundMessageId: message.id,
              screen: message.data.screen ?? 'reed',
              ...(reedMessageId ? { reedMessageId } : {}),
            };
            notificationIntentId = await ctx.runMutation(internal.notificationIntents.enqueueIntent, {
              body: message.body,
              createdBy: `outbound:${message.source}`,
              data,
              dedupeKey: `outbound:${message.id}`,
              kind: message.notificationKind,
              priority: message.priority,
              profileId: message.profileId,
              scheduledFor: Date.now(),
              title: message.title,
            });
            await ctx.runMutation(internal.outboundMessages.markPushMaterialized, {
              claimedAt: message.claimedAt,
              notificationIntentId,
              outboundMessageId: message.id,
              updatedAt: Date.now(),
            });
          }
        }

        await ctx.runMutation(internal.outboundMessages.markSent, {
          claimedAt: message.claimedAt,
          completedAt: Date.now(),
          notificationIntentId,
          outboundMessageId: message.id,
          reedMessageId,
        });
        await captureBackendEvent('outbound_message_sent', {
          kind: message.kind,
          notification_intent_created: Boolean(notificationIntentId),
          outbound_message_id: message.id,
          reed_message_created: Boolean(reedMessageId),
          source: message.source,
        }, message.profileId);
      } catch (error) {
        await ctx.runMutation(internal.outboundMessages.markFailed, {
          claimedAt: message.claimedAt,
          error: error instanceof Error ? error.message : 'outbound_send_failed',
          failedAt: Date.now(),
          outboundMessageId: message.id,
        });
        await captureBackendEvent('outbound_message_failed', {
          error: error instanceof Error ? error.message : 'outbound_send_failed',
          kind: message.kind,
          outbound_message_id: message.id,
          source: message.source,
        }, message.profileId);
      }
    }

    return null;
  },
});

function assertOutboundMessage(args: {
  body?: string;
  channels: { push: boolean; reedChat: boolean };
  chatMessageText?: string;
  dedupeKey: string;
  expiresAt?: number;
  kind: string;
  notificationKind?: NotificationKind;
  scheduledFor: number;
  source: string;
  title?: string;
}) {
  if (!args.channels.push && !args.channels.reedChat) {
    throw new ConvexError('Outbound message must have at least one channel.');
  }
  if (!args.dedupeKey.trim()) throw new ConvexError('Outbound dedupe key is required.');
  if (!args.kind.trim()) throw new ConvexError('Outbound kind is required.');
  if (!args.source.trim()) throw new ConvexError('Outbound source is required.');
  if (args.expiresAt !== undefined && args.expiresAt <= args.scheduledFor) {
    throw new ConvexError('Outbound expiry must be after the scheduled time.');
  }
  if (args.channels.reedChat && !args.chatMessageText?.trim()) {
    throw new ConvexError('Reed chat outbound messages need chat text.');
  }
  if (args.channels.push) {
    if (!args.notificationKind) throw new ConvexError('Push outbound messages need a notification kind.');
    if (!args.title?.trim()) throw new ConvexError('Push outbound messages need a title.');
    if (!args.body?.trim()) throw new ConvexError('Push outbound messages need a body.');
  }
}
