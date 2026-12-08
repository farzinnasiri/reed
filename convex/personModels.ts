import { v } from 'convex/values';
import { mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { requireViewerProfile } from './profiles';

// The person, in plain words: Reed's picture of them, plus what they value, how to talk to them,
// their constraints and what moves them. Always loaded. They can edit it; Reed's background
// reflection never overwrites a picture they edited.

const FIELD_MAX = 1_500;
const SUMMARY_MAX = 6_000;

const personFields = {
  summary: v.optional(v.string()),
  values: v.optional(v.string()),
  howToTalk: v.optional(v.string()),
  constraints: v.optional(v.string()),
  levers: v.optional(v.string()),
};

export async function loadPersonModel(ctx: QueryCtx | MutationCtx, profileId: Id<'profiles'>) {
  return await ctx.db.query('personModels').withIndex('by_profile_id', q => q.eq('profileId', profileId)).unique();
}

/** The profile's row, created empty the first time something writes to it. */
export async function ensurePersonModel(ctx: MutationCtx, profileId: Id<'profiles'>) {
  const existing = await loadPersonModel(ctx, profileId);
  if (existing) return existing;
  const id = await ctx.db.insert('personModels', { profileId, summary: '', sourceRevision: 0, updatedAt: Date.now() });
  return (await ctx.db.get(id))!;
}

/** A new picture from background reflection. Skipped when the person wrote their own. */
export async function applyReflectionSummary(ctx: MutationCtx, profileId: Id<'profiles'>, summary: string, at: number) {
  const model = await ensurePersonModel(ctx, profileId);
  if (model.editedByPerson) return;
  await ctx.db.patch(model._id, { summary: summary.slice(0, SUMMARY_MAX), sourceRevision: model.sourceRevision + 1, updatedAt: at });
}

export const getMyPersonModel = query({
  args: {},
  handler: async ctx => {
    const profile = await requireViewerProfile(ctx);
    const model = await loadPersonModel(ctx, profile._id);
    if (!model) return null;
    return {
      summary: model.summary,
      values: model.values ?? null,
      howToTalk: model.howToTalk ?? null,
      constraints: model.constraints ?? null,
      levers: model.levers ?? null,
      editedByPerson: model.editedByPerson ?? false,
      revision: model.sourceRevision,
      updatedAt: model.updatedAt,
    };
  },
});

/** Merges the fields given. An empty string clears a field (the summary can't be cleared). */
export const updateMyPersonModel = mutation({
  args: personFields,
  returns: v.null(),
  handler: async (ctx, args) => {
    const profile = await requireViewerProfile(ctx);
    const model = await ensurePersonModel(ctx, profile._id);
    const text = (value: string | undefined, max: number) => value === undefined ? undefined : value.trim().slice(0, max);
    const summary = text(args.summary, SUMMARY_MAX);
    const patch = {
      ...(summary ? { summary, sourceRevision: model.sourceRevision + 1 } : {}),
      ...(args.values !== undefined ? { values: text(args.values, FIELD_MAX) || undefined } : {}),
      ...(args.howToTalk !== undefined ? { howToTalk: text(args.howToTalk, FIELD_MAX) || undefined } : {}),
      ...(args.constraints !== undefined ? { constraints: text(args.constraints, FIELD_MAX) || undefined } : {}),
      ...(args.levers !== undefined ? { levers: text(args.levers, FIELD_MAX) || undefined } : {}),
    };
    if (!Object.keys(patch).length) return null;
    await ctx.db.patch(model._id, { ...patch, editedByPerson: true, updatedAt: Date.now() });
    return null;
  },
});
