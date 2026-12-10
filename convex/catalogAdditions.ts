import { v } from 'convex/values';
import { internalMutation } from './_generated/server';
import { upsertCatalogRow } from './exerciseCatalog';
import { resolveCatalogRecipeKey } from '../domains/workout/recipes';
import { SPORTS, sportCatalogRow } from '../domains/workout/sports-catalog';

/** Adds the sports to the catalog and opens up exercises whose measurements Reed has since learned to log. Safe to run again. */
export const apply = internalMutation({
  args: {},
  returns: v.object({ enabled: v.array(v.string()), sports: v.number() }),
  handler: async ctx => {
    for (const sport of SPORTS) await upsertCatalogRow(ctx, sportCatalogRow(sport));

    const enabled: string[] = [];
    const unsupported = await ctx.db
      .query('exerciseCatalog')
      .withIndex('by_supported_in_live_session', q => q.eq('isSupportedInLiveSession', false))
      .take(500);
    for (const exercise of unsupported) {
      const recipeKey = resolveCatalogRecipeKey(exercise);
      if (!recipeKey) continue;
      await ctx.db.patch(exercise._id, { isSupportedInLiveSession: true, recipeKey, updatedAt: Date.now() });
      enabled.push(exercise.name);
    }
    return { enabled, sports: SPORTS.length };
  },
});
