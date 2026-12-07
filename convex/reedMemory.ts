"use node";

import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalAction } from './_generated/server';
import { createTracer, engineModelRoles, scrubForgotten, writeJournalEntry } from '../reed-engine';

// Reed's journal and forgetting. The journal gets one entry per day they talked, written once the
// day's conversation has gone quiet. Forgetting takes something out of everything Reed wrote
// about the person, not only the note they removed.

export const writeJournalDay = internalAction({
  args: { profileId: v.id('profiles'), afterMessageAt: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const day = await ctx.runQuery(internal.reedMemoryData.loadJournalDay, args);
    if (!day || !day.messages.length) return null;
    const tracer = createTracer({ distinctId: args.profileId, properties: { surface: 'memory', job: 'journal' } });
    try {
      const text = await writeJournalEntry({ ...day, models: engineModelRoles().summary, tracer });
      await ctx.runMutation(internal.reedMemoryData.saveJournalEntry, { profileId: args.profileId, day: day.day, text, throughAt: day.throughAt });
    } catch (error) {
      console.error('[REED_JOURNAL_FAILED]', error instanceof Error ? error.message : 'unknown');
    } finally {
      await tracer.flush();
    }
    return null;
  },
});

export const forgetEverywhere = internalAction({
  args: { profileId: v.id('profiles'), forgotten: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const targets = await ctx.runQuery(internal.reedMemoryData.loadForgetTargets, args);
    const models = engineModelRoles().memory;
    const tracer = createTracer({ distinctId: args.profileId, properties: { surface: 'memory', job: 'forget' } });
    try {
      const scrub = (text: string) => scrubForgotten({ text, forgotten: args.forgotten, models, tracer });
      const picture = targets.picture ? { id: targets.picture.id, text: await scrub(targets.picture.text) } : undefined;
      // After consolidation the person model usually holds the same text as the latest picture.
      const person = targets.person ? { id: targets.person.id, text: targets.person.text === targets.picture?.text && picture ? picture.text : await scrub(targets.person.text) } : undefined;
      const journal = await Promise.all(targets.journal.map(async entry => ({ id: entry.id, text: await scrub(entry.text) })));
      await ctx.runMutation(internal.reedMemoryData.saveScrubbed, {
        ...(picture && picture.text !== targets.picture?.text ? { picture } : {}),
        ...(person && person.text !== targets.person?.text ? { person } : {}),
        journal: journal.filter((entry, index) => entry.text !== targets.journal[index].text),
      });
    } catch (error) {
      console.error('[REED_FORGET_FAILED]', error instanceof Error ? error.message : 'unknown');
    } finally {
      await tracer.flush();
    }
    return null;
  },
});
