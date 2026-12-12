import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalMutation, type ActionCtx } from './_generated/server';
import { REPLY_NONCE } from './notificationAnswers';
import type { ClaimedNotificationIntent } from './notificationTypes';
import { loadProfileTimeZone } from './profileTimeZone';
import { startTurn } from './reed';

// Answering Reed from the notification itself, without opening the app. The phone may be locked
// and the app not running, so nobody is signed in there: each notification carries a key that
// posts one message to that person's chat, and nothing else. Reed's answer comes back as a
// notification too.

export const NOTIFICATION_REPLY_PATH = '/notification-reply';
/** The phone's name for "a message from Reed, with a Reply button" (lib/notification-replies.ts). */
const REED_MESSAGE_CATEGORY = 'reed_message';
const KEY_LIVES_MS = 7 * 24 * 60 * 60 * 1000;

/** What makes a push answerable: only Reed's own messages are. */
export async function replyOptions(ctx: ActionCtx, intent: ClaimedNotificationIntent) {
  if (!intent.data.reedMessageId) return null;
  const key = [...crypto.getRandomValues(new Uint8Array(32))].map(byte => byte.toString(16).padStart(2, '0')).join('');
  await ctx.runMutation(internal.notificationReplies.grantKey, { intentId: intent.intentId, replyKeyHash: await hashOf(key) });
  return {
    categoryId: REED_MESSAGE_CATEGORY,
    data: { profileId: intent.profileId, replyId: intent.intentId, replyKey: key, replyUrl: `${process.env.CONVEX_SITE_URL}${NOTIFICATION_REPLY_PATH}` },
  };
}

export const grantKey = internalMutation({
  args: { intentId: v.id('notificationIntents'), replyKeyHash: v.string() },
  returns: v.null(),
  handler: async (ctx, { intentId, replyKeyHash }) => {
    await ctx.db.patch(intentId, { replyKeyHash });
    return null;
  },
});

/** `{ key, text }` from the phone: 204 once the message is in the chat. Sending it again changes nothing. */
export async function notificationReplyHttp(ctx: ActionCtx, request: Request) {
  const body: unknown = await request.json().catch(() => null);
  const { key, text } = (body ?? {}) as { key?: unknown; text?: unknown };
  if (typeof key !== 'string' || typeof text !== 'string' || !text.trim() || text.length > 8000) return new Response(null, { status: 400 });
  const accepted = await ctx.runMutation(internal.notificationReplies.receive, { replyKeyHash: await hashOf(key), text });
  return new Response(null, { status: accepted ? 204 : 404 });
}

export const receive = internalMutation({
  args: { replyKeyHash: v.string(), text: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { replyKeyHash, text }) => {
    const intent = await ctx.db.query('notificationIntents').withIndex('by_reply_key_hash', q => q.eq('replyKeyHash', replyKeyHash)).unique();
    const profile = intent && Date.now() - intent.createdAt < KEY_LIVES_MS ? await ctx.db.get(intent.profileId) : null;
    if (!intent || !profile) return false;
    // Signing out or turning updates off ends this too.
    const device = await ctx.db.query('notificationDevices').withIndex('by_profile_id_and_enabled', q => q.eq('profileId', profile._id).eq('enabled', true)).first();
    if (!device) return false;
    const quoteId = intent.data.reedMessageId ? ctx.db.normalizeId('reedMessages', intent.data.reedMessageId) ?? undefined : undefined;
    await startTurn(ctx, profile, { clientNonce: `${REPLY_NONCE}${intent._id}`, quoteId, clientTimeZone: await loadProfileTimeZone(ctx, profile._id), content: text, source: 'typed' });
    return true;
  },
});

async function hashOf(key: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
