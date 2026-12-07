import { v } from 'convex/values';
import { internalMutation, internalQuery } from './_generated/server';
import { getLocalParts, localDayBounds, localDayNumber, normalizeTimeZone } from './localCalendar';
import { loadProfileTimeZone } from './profileTimeZone';
import { isInternalArtifactMessage } from './reed';
import { loadPersonModel } from './memoryConsolidation';

// Reads and writes behind Reed's journal and forgetting (the actions are in reedMemory.ts).

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const pad = (value: number) => String(value).padStart(2, '0');

/**
 * The day a journal write covers, if it should still happen: the write scheduled after the last
 * message of a day does the work; earlier ones stand down.
 */
export const loadJournalDay = internalQuery({
  args: { profileId: v.id('profiles'), afterMessageAt: v.number() },
  handler: async (ctx, { profileId, afterMessageAt }) => {
    const zone = normalizeTimeZone(await loadProfileTimeZone(ctx, profileId));
    const dayNumber = localDayNumber(afterMessageAt, zone);
    const bounds = localDayBounds(dayNumber, zone);
    const messages = (await ctx.db.query('reedMessages').withIndex('by_profile_id_and_created_at', q => q.eq('profileId', profileId).gte('createdAt', bounds.startAt).lt('createdAt', bounds.endAt)).take(300))
      .filter(message => message.status === 'sent' && !isInternalArtifactMessage(message) && message.content.trim());
    const latest = messages.at(-1);
    if (!latest || (latest.completedAt ?? latest.createdAt) > afterMessageAt) return null;
    const parts = getLocalParts(afterMessageAt, zone);
    const day = `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
    const sessions = await ctx.db.query('liveSessions').withIndex('by_profile_id_and_status_and_started_at', q => q.eq('profileId', profileId).eq('status', 'ended').gte('startedAt', bounds.startAt).lt('startedAt', bounds.endAt)).take(10);
    const training = await Promise.all(sessions.map(async session => {
      const exercises = await ctx.db.query('liveSessionExercises').withIndex('by_session_id_and_position', q => q.eq('sessionId', session._id)).take(12);
      const minutes = session.endedAt ? Math.round((session.endedAt - session.startedAt) / 60_000) : null;
      return `${minutes ? `${minutes} min: ` : ''}${exercises.map(exercise => exercise.exerciseName).join(', ')}${session.userNotes ? ` (their note: ${session.userNotes})` : ''}`;
    }));
    const previous = await ctx.db.query('reedJournalEntries').withIndex('by_profile_id_and_day', q => q.eq('profileId', profileId).eq('day', day)).unique();
    const clock = (at: number) => { const local = getLocalParts(at, zone); return `${pad(local.hour)}:${pad(local.minute)}`; };
    return {
      day,
      weekday: WEEKDAYS[new Date(`${day}T12:00:00Z`).getUTCDay()],
      messages: messages.map(message => ({ role: message.role, content: message.content.slice(0, 2_000), at: clock(message.createdAt) })),
      training,
      previousEntry: previous?.text ?? null,
      throughAt: latest.completedAt ?? latest.createdAt,
    };
  },
});

export const saveJournalEntry = internalMutation({
  args: { profileId: v.id('profiles'), day: v.string(), text: v.string(), throughAt: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const now = Date.now();
    const existing = await ctx.db.query('reedJournalEntries').withIndex('by_profile_id_and_day', q => q.eq('profileId', args.profileId).eq('day', args.day)).unique();
    if (existing && existing.sourceThroughAt > args.throughAt) return null;
    if (existing) await ctx.db.patch(existing._id, { text: args.text, sourceThroughAt: args.throughAt, updatedAt: now });
    else await ctx.db.insert('reedJournalEntries', { profileId: args.profileId, day: args.day, text: args.text, sourceThroughAt: args.throughAt, createdAt: now, updatedAt: now });
    return null;
  },
});

/** Reed's own writing that may mention something the person asked him to forget. */
export const loadForgetTargets = internalQuery({
  args: { profileId: v.id('profiles'), forgotten: v.string() },
  handler: async (ctx, { profileId, forgotten }) => {
    const picture = await ctx.db.query('reedCoachMentalModels').withIndex('by_profile_id_and_updated_at', q => q.eq('profileId', profileId)).order('desc').first();
    const person = await loadPersonModel(ctx, profileId);
    const entries = await ctx.db.query('reedJournalEntries').withSearchIndex('search_text', q => q.search('text', forgotten).eq('profileId', profileId)).take(10);
    return {
      picture: picture ? { id: picture._id, text: picture.content } : null,
      // The consolidated picture, unless they wrote it themselves.
      person: person && !person.editedByPerson && person.summary.trim() ? { id: person._id, text: person.summary } : null,
      journal: entries.map(entry => ({ id: entry._id, text: entry.text })),
    };
  },
});

export const saveScrubbed = internalMutation({
  args: {
    picture: v.optional(v.object({ id: v.id('reedCoachMentalModels'), text: v.string() })),
    person: v.optional(v.object({ id: v.id('personModels'), text: v.string() })),
    journal: v.array(v.object({ id: v.id('reedJournalEntries'), text: v.string() })),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const now = Date.now();
    // The picture is edited in place: forgetting isn't a new revision of who they are.
    if (args.picture) await ctx.db.patch(args.picture.id, { content: args.picture.text });
    if (args.person) await ctx.db.patch(args.person.id, { summary: args.person.text });
    for (const entry of args.journal) await ctx.db.patch(entry.id, { text: entry.text, updatedAt: now });
    return null;
  },
});
