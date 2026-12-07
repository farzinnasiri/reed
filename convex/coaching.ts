import { ConvexError, v } from 'convex/values';
import { mutation, query, type QueryCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { requireViewerProfile } from './profiles';
import { readAgreement } from './reedEngineData';

// How the person wants Reed to coach them (Settings → How Reed coaches you). The engine reads
// it as a written agreement under the soul (reed-engine/prompts/agreement.ts); check-in
// frequency and chat length also follow it. Strong language and the hardest push need consent,
// recorded with the wording version, and every change is kept.

/** Bump when the consent wording in the app changes. */
export const COACHING_CONSENT_VERSION = 'coaching-consent-2026-10-15';

const DAY = 24 * 60 * 60 * 1000;
/** Days between Reed's own check-in reviews, by the check-ins setting. */
const CHECK_IN_INTERVAL_DAYS = [10, 7, 3] as const;

export function checkInIntervalMs(checkIns: number) {
  return CHECK_IN_INTERVAL_DAYS[Math.max(0, Math.min(2, Math.round(checkIns)))] * DAY;
}

export async function loadCheckInIntervalMs(ctx: QueryCtx, profileId: Id<'profiles'>) {
  return checkInIntervalMs((await readAgreement(ctx, profileId)).checkIns);
}

export const getMyAgreement = query({
  args: {},
  handler: async ctx => {
    const profile = await requireViewerProfile(ctx);
    const row = await ctx.db.query('coachingAgreements').withIndex('by_profile_id', q => q.eq('profileId', profile._id)).unique();
    const agreement = await readAgreement(ctx, profile._id);
    return {
      ...agreement,
      consent: {
        swearing: Boolean(row?.swearingConsent && row.swearingConsent.version === COACHING_CONSENT_VERSION),
        relentless: Boolean(row?.relentlessConsent && row.relentlessConsent.version === COACHING_CONSENT_VERSION),
        version: COACHING_CONSENT_VERSION,
      },
    };
  },
});

export const updateMyAgreement = mutation({
  args: {
    push: v.optional(v.number()),
    language: v.optional(v.union(v.literal('clean'), v.literal('casual'), v.literal('swearing'))),
    depth: v.optional(v.number()),
    warmth: v.optional(v.number()),
    checkIns: v.optional(v.number()),
    ownWords: v.optional(v.union(v.string(), v.null())),
    /** The consent version the person just agreed to, when turning on swearing or Relentless. */
    consentVersion: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const now = Date.now();
    const row = await ctx.db.query('coachingAgreements').withIndex('by_profile_id', q => q.eq('profileId', profile._id)).unique();
    const before = await readAgreement(ctx, profile._id);
    const step = (value: number | undefined, max: number, fallback: number) => value === undefined ? fallback : Math.max(0, Math.min(max, Math.round(value)));
    const next = {
      push: step(args.push, 3, before.push),
      language: args.language ?? before.language,
      depth: step(args.depth, 2, before.depth),
      warmth: step(args.warmth, 2, before.warmth),
      checkIns: step(args.checkIns, 2, before.checkIns),
      ownWords: args.ownWords === undefined ? before.ownWords : args.ownWords?.trim().slice(0, 500) || null,
    };
    const agreed = args.consentVersion === COACHING_CONSENT_VERSION;
    if (args.consentVersion && !agreed) throw new ConvexError('That consent text is out of date. Close and open the settings again.');
    const hasConsent = (existing: { version: string } | undefined) => existing?.version === COACHING_CONSENT_VERSION;
    const swearingConsent = next.language === 'swearing' && !hasConsent(row?.swearingConsent)
      ? agreed ? { acceptedAt: now, version: COACHING_CONSENT_VERSION } : null
      : row?.swearingConsent;
    const relentlessConsent = next.push === 3 && !hasConsent(row?.relentlessConsent)
      ? agreed ? { acceptedAt: now, version: COACHING_CONSENT_VERSION } : null
      : row?.relentlessConsent;
    if (swearingConsent === null || relentlessConsent === null) throw new ConvexError('Strong language and Relentless need your consent first.');

    const fields = {
      push: next.push,
      language: next.language,
      depth: next.depth,
      warmth: next.warmth,
      checkIns: next.checkIns,
      ownWords: next.ownWords ?? undefined,
      swearingConsent,
      relentlessConsent,
      updatedAt: now,
    };
    if (row) await ctx.db.patch(row._id, fields);
    else await ctx.db.insert('coachingAgreements', { profileId: profile._id, ...fields });
    await ctx.db.insert('coachingAgreementChanges', {
      profileId: profile._id,
      at: now,
      before: { push: before.push, language: before.language, depth: before.depth, warmth: before.warmth, checkIns: before.checkIns, ownWords: before.ownWords },
      after: next,
      ...(agreed ? { consentVersion: COACHING_CONSENT_VERSION } : {}),
    });

    // Check-in frequency follows the setting from the next review on.
    if (next.checkIns !== before.checkIns) {
      const state = await ctx.db.query('outreachStates').withIndex('by_profile_id', q => q.eq('profileId', profile._id)).unique();
      if (state && state.status === 'active') await ctx.db.patch(state._id, { nextReviewAt: Math.min(state.nextReviewAt, now + checkInIntervalMs(next.checkIns)), updatedAt: now });
    }
    return null;
  },
});
