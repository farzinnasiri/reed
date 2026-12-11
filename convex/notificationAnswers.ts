import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { ANSWER_MAX_LENGTH } from './notificationTypes';

/** How a message sent from a notification is known. The phone uses it too (lib/notification-replies.ts). */
export const REPLY_NONCE = 'notification:';

/** When the last thing they wrote came from a notification (notificationReplies.ts), Reed's answer goes back as one. */
export async function answerByNotification(ctx: MutationCtx, reply: Doc<'reedMessages'>, text: string) {
  const recent = await ctx.db.query('reedMessages').withIndex('by_thread_id_and_created_at', q => q.eq('threadId', reply.threadId)).order('desc').take(20);
  if (!recent.find(({ role }) => role === 'user')?.clientNonce?.startsWith(REPLY_NONCE)) return;
  const body = asNotificationText(text);
  if (!body) return;
  const now = Date.now();
  await ctx.runMutation(internal.notificationIntents.enqueueIntent, {
    body,
    createdBy: 'reply',
    data: { reedMessageId: reply._id, screen: 'reed' },
    dedupeKey: `answer:${reply._id}:${reply.attempt ?? 1}`,
    expiresAt: now + 60 * 60 * 1000,
    kind: 'answer',
    priority: 'high',
    profileId: reply.profileId,
    scheduledFor: now,
    title: 'Reed',
  });
  await ctx.scheduler.runAfter(0, internal.notificationDelivery.sendDueIntents, {});
}

/** Notifications show plain text, so the chat's bold and italics go. */
function asNotificationText(text: string) {
  const plain = text.replace(/\*\*|__/g, '').replace(/(^|\s)[*_]([^*_\n]+)[*_](?=\s|[.,!?:;]|$)/g, '$1$2').trim();
  return plain.length > ANSWER_MAX_LENGTH ? `${plain.slice(0, ANSWER_MAX_LENGTH - 1).trimEnd()}…` : plain;
}
