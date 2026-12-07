import { v } from 'convex/values';
import { actionClaimIsLive } from './actionLease';
import { loadCheckInIntervalMs } from './coaching';
import { internalMutation } from './_generated/server';

const DEFAULT_FIRST_REVIEW_DELAY_MS = 3 * 60 * 60 * 1000;
const MAX_CLAIM_BATCH = 10;

export const ensureScheduled = internalMutation({
  args: {
    now: v.optional(v.number()),
    profileId: v.id('profiles'),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const now = args.now ?? Date.now();
    const existing = await ctx.db
      .query('outreachStates')
      .withIndex('by_profile_id', q => q.eq('profileId', args.profileId))
      .first();

    if (existing) {
      if (existing.status === 'paused' || existing.status === 'active') return null;
      // A live review owns the row. An abandoned one is due again, including when an older claim had already moved the clock forward.
      if (actionClaimIsLive(existing.claimedAt, now)) return null;
      await ctx.db.patch(existing._id, {
        claimedAt: undefined,
        status: 'active',
        updatedAt: now,
        ...(existing.nextReviewAt > now ? { nextReviewAt: now } : {}),
      });
      return null;
    }

    await ctx.db.insert('outreachStates', {
      nextReviewAt: now + DEFAULT_FIRST_REVIEW_DELAY_MS,
      profileId: args.profileId,
      status: 'active',
      updatedAt: now,
    });
    return null;
  },
});

export const claimDue = internalMutation({
  args: { now: v.number() },
  returns: v.array(v.object({
    claimedAt: v.number(),
    profileId: v.id('profiles'),
    stateId: v.id('outreachStates'),
  })),
  handler: async (ctx, args) => {
    const abandoned = (await ctx.db
      .query('outreachStates')
      .withIndex('by_next_review_at', q => q.eq('status', 'processing'))
      .take(MAX_CLAIM_BATCH))
      .filter(row => !actionClaimIsLive(row.claimedAt, args.now));
    const due = abandoned.length >= MAX_CLAIM_BATCH ? [] : await ctx.db
      .query('outreachStates')
      .withIndex('by_next_review_at', q => q.eq('status', 'active').lte('nextReviewAt', args.now))
      .take(MAX_CLAIM_BATCH - abandoned.length);
    const rows = [...abandoned, ...due];

    for (const row of rows) {
      // The interval moves when the review finishes, not when it is claimed. A killed run stays due.
      await ctx.db.patch(row._id, {
        claimedAt: args.now,
        status: 'processing',
        updatedAt: args.now,
      });
    }

    return rows.map(row => ({ claimedAt: args.now, profileId: row.profileId, stateId: row._id }));
  },
});

export const markCompleted = internalMutation({
  args: {
    claimedAt: v.number(),
    lastOutreachAt: v.optional(v.number()),
    now: v.number(),
    stateId: v.id('outreachStates'),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.stateId);
    if (!row || row.status !== 'processing' || row.claimedAt !== args.claimedAt) return null;
    await ctx.db.patch(args.stateId, {
      claimedAt: undefined,
      error: undefined,
      lastReviewedAt: args.now,
      nextReviewAt: args.now + await loadCheckInIntervalMs(ctx, row.profileId),
      status: 'active',
      updatedAt: args.now,
      ...(args.lastOutreachAt === undefined ? {} : { lastOutreachAt: args.lastOutreachAt }),
    });
    return null;
  },
});

export const markFailed = internalMutation({
  args: {
    claimedAt: v.number(),
    error: v.string(),
    now: v.number(),
    stateId: v.id('outreachStates'),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.stateId);
    if (!row || row.status !== 'processing' || row.claimedAt !== args.claimedAt) return null;
    await ctx.db.patch(args.stateId, {
      claimedAt: undefined,
      error: args.error.slice(0, 500),
      status: 'active',
      updatedAt: args.now,
    });
    return null;
  },
});
