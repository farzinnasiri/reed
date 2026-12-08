import { ConvexError, v } from 'convex/values';
import { mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { requireViewerProfile } from './profiles';
import { confidenceFromScore, journeyStatus, journeyStatusFromLegacy, type JourneyStatus, type LegacyJourneyStatus } from './memoryModelValues';
import { beliefKey } from './beliefs';
import { journeyTargetProgress, type JourneyTarget } from './countedProgress';
import { journeyTargetValidator } from './targetValidators';
import { loadProfileTimeZone } from './profileTimeZone';
import { normalizeTimeZone } from './localCalendar';
import { isTrainingDayMetric } from '../domains/goals/target-evaluation';

// Journeys: the long-running threads of a person's movement life (wakeboarding, handstand,
// body composition), shown to them as the Map. Reed keeps one line of belief about each, the
// current limiter and the number that tracks it. Status is inferred; a shift in focus Reed
// notices is a proposal the person confirms or dismisses in one tap. Their choices always win.

const MAP_ORDER: JourneyStatus[] = ['leading', 'supporting', 'seasonal', 'dormant', 'not_started', 'archived'];
const MAX_JOURNEYS = 100;
const RECENT_DAYS = 28;

const clean = (value: string, max: number) => value.trim().replace(/\s+/g, ' ').slice(0, max);

async function findJourney(ctx: QueryCtx | MutationCtx, profileId: Id<'profiles'>, slug: string) {
  return await ctx.db.query('journeys').withIndex('by_profile_id_and_slug', q => q.eq('profileId', profileId).eq('slug', slug)).first();
}

/**
 * What background reflection concluded about their journeys. A new journey takes Reed's status.
 * A change into or out of leading (a shift in focus) becomes a proposal; so does any change to
 * a journey the person has set themselves, whose words and status Reed never overwrites.
 */
export async function applyReflectionJourneys(ctx: MutationCtx, profileId: Id<'profiles'>, journeys: Array<{ slug: string; title: string; status: LegacyJourneyStatus; confidence: number; summary: string }>, sourceThroughAt: number) {
  const now = Date.now();
  for (const journey of journeys) {
    const status = journeyStatusFromLegacy(journey.status);
    const beliefLine = clean(journey.summary, 1200);
    const existing = await findJourney(ctx, profileId, journey.slug);
    if (!existing) {
      await ctx.db.insert('journeys', { profileId, slug: journey.slug, title: clean(journey.title, 80), status, beliefLine, confidence: confidenceFromScore(journey.confidence), lastEvidenceAt: sourceThroughAt, createdAt: now, updatedAt: now });
      continue;
    }
    const changes = status !== existing.status;
    const proposal = changes ? { proposedStatus: status, proposalReason: clean(journey.summary, 300) } : { proposedStatus: undefined, proposalReason: undefined };
    if (existing.editedByPerson) {
      await ctx.db.patch(existing._id, { ...proposal, lastEvidenceAt: Math.max(existing.lastEvidenceAt, sourceThroughAt), updatedAt: now });
      continue;
    }
    const focusShift = changes && (status === 'leading' || existing.status === 'leading');
    await ctx.db.patch(existing._id, {
      title: clean(journey.title, 80),
      beliefLine,
      confidence: confidenceFromScore(journey.confidence),
      lastEvidenceAt: Math.max(existing.lastEvidenceAt, sourceThroughAt),
      ...(focusShift ? proposal : { status, proposedStatus: undefined, proposalReason: undefined }),
      updatedAt: now,
    });
  }
}

function showJourney(journey: Doc<'journeys'>) {
  return {
    slug: journey.slug,
    title: journey.title,
    status: journey.status,
    proposedStatus: journey.proposedStatus ?? null,
    proposalReason: journey.proposalReason ?? null,
    beliefLine: journey.beliefLine,
    confidence: journey.confidence,
    limiter: journey.limiter ?? null,
    trackingMetric: journey.trackingMetric ?? null,
    evidenceSummary: journey.evidenceSummary ?? null,
    lastEvidenceAt: journey.lastEvidenceAt,
    editedByPerson: journey.editedByPerson ?? false,
    updatedAt: journey.updatedAt,
  };
}

const sameThread = (activityType: string | undefined, slug: string) => Boolean(activityType) && activityType!.replace(/_/g, '-') === slug.replace(/_/g, '-');

/**
 * The Map: their journeys in order of how much they lead right now, each with the beliefs that
 * belong to it and how many activities they told Reed about in the last four weeks. `now` is the
 * client's clock rounded to five minutes (AGENTS.md invariant 10).
 */
export const getMap = query({
  args: { now: v.number(), includeArchived: v.optional(v.boolean()) },
  handler: async (ctx, { now, includeArchived }) => {
    const profile = await requireViewerProfile(ctx);
    const since = now - RECENT_DAYS * 86_400_000;
    const [journeys, beliefs, activeEvidence, correctedEvidence] = await Promise.all([
      ctx.db.query('journeys').withIndex('by_profile_id_and_updated_at', q => q.eq('profileId', profile._id)).order('desc').take(MAX_JOURNEYS),
      ctx.db.query('beliefs').withIndex('by_profile_id_and_scope_and_status', q => q.eq('profileId', profile._id).eq('scope', 'journey').eq('status', 'active')).take(150),
      ctx.db.query('evidence').withIndex('by_profile_id_and_status_and_observed_at', q => q.eq('profileId', profile._id).eq('status', 'active').gte('observedAt', since).lte('observedAt', now)).take(200),
      ctx.db.query('evidence').withIndex('by_profile_id_and_status_and_observed_at', q => q.eq('profileId', profile._id).eq('status', 'corrected').gte('observedAt', since).lte('observedAt', now)).take(200),
    ]);
    const activities = [...activeEvidence, ...correctedEvidence].filter(row => row.kind === 'activity');
    const shown = journeys
      .filter(journey => includeArchived || journey.status !== 'archived')
      .sort((a, b) => MAP_ORDER.indexOf(a.status) - MAP_ORDER.indexOf(b.status) || b.updatedAt - a.updatedAt);
    const zone = await loadProfileTimeZone(ctx, profile._id);
    const targets = await Promise.all(shown.map(journey => journey.target ? journeyTargetProgress(ctx, profile._id, journey.target, zone, now) : null));
    return {
      journeys: shown.map((journey, index) => ({
        ...showJourney(journey),
        target: targets[index],
        beliefs: beliefs.filter(belief => belief.journeySlug === journey.slug).map(belief => ({ key: belief.key, statement: belief.statement, confidence: belief.confidence, editedByPerson: belief.editedByPerson ?? false })),
        recentActivityCount: activities.filter(row => sameThread(row.activityType, journey.slug)).length,
      })),
      recentActivityCount: activities.length,
      openProposals: shown.filter(journey => journey.proposedStatus).length,
    };
  },
});

async function ownJourney(ctx: MutationCtx, slug: string) {
  const profile = await requireViewerProfile(ctx);
  const journey = await findJourney(ctx, profile._id, slug);
  if (!journey) throw new ConvexError('That journey is gone.');
  return journey;
}

/** One tap: the person says where a journey stands. */
export const setJourneyStatus = mutation({
  args: { slug: v.string(), status: journeyStatus },
  returns: v.null(),
  handler: async (ctx, { slug, status }) => {
    const journey = await ownJourney(ctx, slug);
    await ctx.db.patch(journey._id, { status, proposedStatus: undefined, proposalReason: undefined, editedByPerson: true, updatedAt: Date.now() });
    return null;
  },
});

/** "Yes, that's the shift": Reed's proposed status becomes the status. */
export const confirmJourneyProposal = mutation({
  args: { slug: v.string() },
  returns: v.null(),
  handler: async (ctx, { slug }) => {
    const journey = await ownJourney(ctx, slug);
    if (!journey.proposedStatus) return null;
    await ctx.db.patch(journey._id, { status: journey.proposedStatus, proposedStatus: undefined, proposalReason: undefined, editedByPerson: true, updatedAt: Date.now() });
    return null;
  },
});

/** "No, it's where it was": the status stays and counts as theirs. */
export const dismissJourneyProposal = mutation({
  args: { slug: v.string() },
  returns: v.null(),
  handler: async (ctx, { slug }) => {
    const journey = await ownJourney(ctx, slug);
    if (!journey.proposedStatus) return null;
    await ctx.db.patch(journey._id, { proposedStatus: undefined, proposalReason: undefined, editedByPerson: true, updatedAt: Date.now() });
    return null;
  },
});

/** The person corrects Reed's line about a journey, its limiter or the number that tracks it. */
export const updateJourneyBelief = mutation({
  args: { slug: v.string(), beliefLine: v.optional(v.string()), limiter: v.optional(v.string()), trackingMetric: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const journey = await ownJourney(ctx, args.slug);
    const beliefLine = args.beliefLine === undefined ? undefined : clean(args.beliefLine, 400);
    if (beliefLine === '') throw new ConvexError('Say something about it, or archive it instead.');
    await ctx.db.patch(journey._id, {
      ...(beliefLine ? { beliefLine, confidence: 'confident' as const } : {}),
      ...(args.limiter !== undefined ? { limiter: clean(args.limiter, 200) || undefined } : {}),
      ...(args.trackingMetric !== undefined ? { trackingMetric: clean(args.trackingMetric, 120) || undefined } : {}),
      editedByPerson: true,
      updatedAt: Date.now(),
    });
    return null;
  },
});

/** The person adds a journey Reed hasn't picked up, or renames and resets one. */
export const createOrUpdateJourney = mutation({
  args: { slug: v.optional(v.string()), title: v.string(), status: v.optional(journeyStatus), beliefLine: v.optional(v.string()), limiter: v.optional(v.string()), trackingMetric: v.optional(v.string()) },
  returns: v.object({ slug: v.string() }),
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const title = clean(args.title, 80);
    const slug = beliefKey(args.slug ?? title);
    if (!title || !slug) throw new ConvexError('A journey needs a name.');
    const now = Date.now();
    const fields = {
      title,
      ...(args.status ? { status: args.status, proposedStatus: undefined, proposalReason: undefined } : {}),
      ...(args.beliefLine?.trim() ? { beliefLine: clean(args.beliefLine, 400), confidence: 'confident' as const } : {}),
      ...(args.limiter !== undefined ? { limiter: clean(args.limiter, 200) || undefined } : {}),
      ...(args.trackingMetric !== undefined ? { trackingMetric: clean(args.trackingMetric, 120) || undefined } : {}),
      editedByPerson: true,
      updatedAt: now,
    };
    const existing = await findJourney(ctx, profile._id, slug);
    if (existing) await ctx.db.patch(existing._id, fields);
    else await ctx.db.insert('journeys', { profileId: profile._id, slug, status: 'not_started', beliefLine: title, confidence: 'confident', lastEvidenceAt: now, createdAt: now, ...fields });
    return { slug };
  },
});

function localToday(timeZone: string, now: number) {
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: normalizeTimeZone(timeZone) }).format(new Date(now));
}

/** Checks a tracked number: a once-off outcome, counted from `startsOn`, optionally by `endsOn`. */
export function checkJourneyTarget(target: JourneyTarget): JourneyTarget {
  const title = clean(target.title, 80);
  if (!title) throw new ConvexError('Name the number, e.g. "Bench 100 kg".');
  if (target.rule.cadence !== 'once') throw new ConvexError('A journey tracks one number. A weekly or total dose is a commitment.');
  if (!Number.isFinite(target.rule.threshold) || target.rule.threshold <= 0) throw new ConvexError('The target must be more than zero.');
  if (isTrainingDayMetric(target.rule.metricKind) === Boolean(target.rule.exerciseCatalogId)) throw new ConvexError('Exercise targets need an exercise; training days cannot have one.');
  if (target.endsOn !== undefined && !(/^\d{4}-\d{2}-\d{2}$/.test(target.endsOn) && target.endsOn >= target.startsOn)) throw new ConvexError('The end day must be a real date after it starts.');
  return { ...target, title };
}

/** The person sets the number a journey tracks, counted from today. Replaces any earlier one. */
export const setJourneyTarget = mutation({
  args: { slug: v.string(), title: v.string(), rule: journeyTargetValidator.fields.rule, endsOn: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const journey = await ownJourney(ctx, args.slug);
    const now = Date.now();
    const startsOn = localToday(await loadProfileTimeZone(ctx, journey.profileId), now);
    const target = checkJourneyTarget({ title: args.title, rule: args.rule, startsOn, ...(args.endsOn ? { endsOn: args.endsOn } : {}) });
    await ctx.db.patch(journey._id, { target, editedByPerson: true, updatedAt: now });
    return null;
  },
});

export const clearJourneyTarget = mutation({
  args: { slug: v.string() },
  returns: v.null(),
  handler: async (ctx, { slug }) => {
    const journey = await ownJourney(ctx, slug);
    if (!journey.target) return null;
    await ctx.db.patch(journey._id, { target: undefined, editedByPerson: true, updatedAt: Date.now() });
    return null;
  },
});
