import { ConvexError, v } from 'convex/values';
import { mutation, query, type MutationCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { requireViewerProfile } from './profiles';
import { insertProbeEvidence } from './evidence';
import type { ProbeDraft } from './memoryModelValues';

// Probes: the cheapest evidence that would settle what Reed can't see in the logs (a photo to
// mark up, a timed hold, a choice). Reed asks with `ask_probe`; the probe is saved with the reply
// and shown as a card. Answering it records `probe` evidence; either way it collapses to a receipt.
// open -> answered | dismissed, once (docs/state-machines.md).

const MAX_PROMPT = 180;
const MAX_WHY = 200;
const MAX_OPTION = 48;
const MAX_LABEL = 48;
const MAX_UNIT = 16;
const MAX_SUMMARY = 300;

const clean = (value: string, max: number) => value.trim().replace(/\s+/g, ' ').slice(0, max);

/** A probe draft as it may be stored, or null when it can't stand as one (choices without options, a test without a spec). */
export function cleanProbeDraft(draft: ProbeDraft): ProbeDraft | null {
  const prompt = clean(draft.prompt, MAX_PROMPT);
  if (!prompt) return null;
  const why = draft.why ? clean(draft.why, MAX_WHY) : '';
  const base = { kind: draft.kind, prompt, ...(why ? { why } : {}) };
  if (draft.kind === 'choices') {
    const seen = new Set<string>();
    const options = (draft.options ?? []).map(option => clean(option, MAX_OPTION)).filter(option => {
      const key = option.toLowerCase();
      if (!option || seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, 5);
    return options.length >= 2 ? { ...base, options } : null;
  }
  if (draft.kind === 'quick_test') {
    const spec = draft.testSpec;
    const label = spec ? clean(spec.label, MAX_LABEL) : '';
    if (!spec || !label) return null;
    const unit = spec.mode === 'timed_hold' ? 's' : spec.unit ? clean(spec.unit, MAX_UNIT) : '';
    return { ...base, testSpec: { mode: spec.mode, label, ...(unit ? { unit } : {}) } };
  }
  return base;
}

/** Saves the probe a turn asked for, attached to the reply that asks. Null when the draft is unusable. */
export async function insertProbeForReply(ctx: MutationCtx, profileId: Id<'profiles'>, draft: ProbeDraft, refs: { sourceMessageId?: Id<'reedMessages'>; now: number }) {
  const probe = cleanProbeDraft(draft);
  if (!probe) return null;
  // One probe per reply.
  if (refs.sourceMessageId) {
    const existing = await ctx.db.query('reedProbes').withIndex('by_source_message_id', q => q.eq('sourceMessageId', refs.sourceMessageId)).first();
    if (existing) return existing._id;
  }
  return await ctx.db.insert('reedProbes', {
    profileId,
    ...(refs.sourceMessageId ? { sourceMessageId: refs.sourceMessageId } : {}),
    ...probe,
    status: 'open',
    createdAt: refs.now,
    updatedAt: refs.now,
  });
}

function showProbe(row: Doc<'reedProbes'>) {
  return {
    probeId: row._id,
    kind: row.kind,
    prompt: row.prompt,
    why: row.why ?? null,
    options: row.options ?? null,
    testSpec: row.testSpec ?? null,
    status: row.status,
    responseSummary: row.responseSummary ?? null,
    resolvedAt: row.resolvedAt ?? null,
  };
}

async function ownOpenProbe(ctx: MutationCtx, probeId: Id<'reedProbes'>) {
  const profile = await requireViewerProfile(ctx);
  const row = await ctx.db.get(probeId);
  if (!row || row.profileId !== profile._id) throw new ConvexError('That question is gone.');
  if (row.status !== 'open') throw new ConvexError('That question is already settled.');
  return { profile, row };
}

/** Live read for a `probe` card in chat, scoped to the viewer. */
export const getById = query({
  args: { probeId: v.id('reedProbes') },
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const row = await ctx.db.get(args.probeId);
    return row && row.profileId === profile._id ? showProbe(row) : null;
  },
});

export const answerProbe = mutation({
  args: {
    probeId: v.id('reedProbes'),
    summary: v.string(),
    numericValue: v.optional(v.number()),
    unit: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { profile, row } = await ownOpenProbe(ctx, args.probeId);
    if (args.numericValue !== undefined && !(Number.isFinite(args.numericValue) && args.numericValue >= 0)) throw new ConvexError('That number doesn\'t look right.');
    // The number is part of what they said; evidence keeps it in words.
    const measured = args.numericValue !== undefined ? `${Math.round(args.numericValue * 10) / 10}${args.unit ? ` ${clean(args.unit, MAX_UNIT)}` : ''}` : '';
    const summary = clean(args.summary, MAX_SUMMARY) || measured;
    if (!summary) throw new ConvexError('Say what you found.');
    const now = Date.now();
    const evidenceId = await insertProbeEvidence(ctx, profile._id, { title: row.prompt, summary, sourceMessageId: row.sourceMessageId, now });
    await ctx.db.patch(row._id, { status: 'answered', responseSummary: summary, evidenceId, resolvedAt: now, updatedAt: now });
    return null;
  },
});

export const dismissProbe = mutation({
  args: { probeId: v.id('reedProbes'), reason: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { row } = await ownOpenProbe(ctx, args.probeId);
    const now = Date.now();
    await ctx.db.patch(row._id, { status: 'dismissed', responseSummary: (args.reason ? clean(args.reason, 80) : '') || 'Skipped', resolvedAt: now, updatedAt: now });
    return null;
  },
});
