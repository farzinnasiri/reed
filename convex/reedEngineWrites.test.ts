/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import schema from './schema';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
const modules = import.meta.glob('./**/*.ts');
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const NO_EFFECTS = { notes: [], retire: [], jobs: [] };

async function fixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const profileId = await ctx.db.insert('profiles', { authUserId: 'test|viewer', email: 'viewer@example.test', updatedAt: 1 });
    const threadId = await ctx.db.insert('reedThreads', { profileId, status: 'active', createdAt: 1, updatedAt: 1 });
    return { profileId, threadId };
  });
  const viewer = t.withIdentity({ subject: 'viewer', issuer: 'test', tokenIdentifier: 'test|viewer', email: 'viewer@example.test' });
  return { t, viewer, ...ids };
}

const note = (key: string, text: string, source: 'user' | 'inferred', extra: Record<string, unknown> = {}) => ({ key, kind: 'fact' as const, text, confidence: 0.8, source, ...extra });

/** A note as it is stored now: a belief (memory is migrated on its first write), read in note words. */
async function noteRow(t: Awaited<ReturnType<typeof fixture>>['t'], profileId: Id<'profiles'>, key: string) {
  const belief = await t.run(ctx => ctx.db.query('beliefs').withIndex('by_profile_id_and_key', q => q.eq('profileId', profileId).eq('key', key)).first());
  return belief && { ...belief, text: belief.statement };
}

const reflection = (profileId: Id<'profiles'>, notesToSave: Array<{ key: string; text: string }>, notesToRetire: Array<{ key: string; reason: string }> = []) => ({
  profileId,
  mentalModel: null,
  modelName: 'test',
  modelProvider: 'test',
  promptHash: 'test',
  sourceFingerprint: `fp-${Math.random()}`,
  sourceThroughAt: 1,
  journeys: null,
  notesToSave: notesToSave.map(item => ({ ...item, kind: 'fact' as const, evidence: 'pattern', confidence: 0.6 })),
  notesToRetire,
});

test('what the person told Reed or wrote themselves outranks what Reed infers', async () => {
  const { t, viewer, profileId } = await fixture();
  await t.mutation(internal.reedEngineWrites.applyQuietEffects, { profileId, effects: { ...NO_EFFECTS, notes: [note('left-knee', 'Left knee hurts on deep squats.', 'user'), note('training-days', 'Trains Monday and Thursday.', 'inferred', { kind: 'commitment', dueOn: '2026-10-16' })] } });

  // Reflection cannot overwrite or retire something they said.
  await t.mutation(internal.reedEngineWrites.saveReflection, reflection(profileId, [{ key: 'left-knee', text: 'Knee is fine now.' }], [{ key: 'left-knee', reason: 'seems fine' }]));
  expect((await noteRow(t, profileId, 'left-knee'))).toMatchObject({ text: 'Left knee hurts on deep squats.', status: 'active', source: 'user' });

  // An update that doesn't mention the due day keeps it.
  await t.mutation(internal.reedEngineWrites.saveReflection, reflection(profileId, [{ key: 'training-days', text: 'Trains Monday, Thursday and sometimes Saturday.' }]));
  expect((await noteRow(t, profileId, 'training-days'))).toMatchObject({ text: 'Trains Monday, Thursday and sometimes Saturday.', dueOn: '2026-10-16' });

  // Their own edit wins over a later inference in conversation, but not over something new they say.
  await viewer.mutation(api.reedEngineWrites.editMyNote, { key: 'training-days', text: 'Monday and Thursday only.' });
  await t.mutation(internal.reedEngineWrites.applyQuietEffects, { profileId, effects: { ...NO_EFFECTS, notes: [note('training-days', 'Probably trains three days.', 'inferred')] } });
  expect((await noteRow(t, profileId, 'training-days'))).toMatchObject({ text: 'Monday and Thursday only.', editedByPerson: true });
  await t.mutation(internal.reedEngineWrites.applyQuietEffects, { profileId, effects: { ...NO_EFFECTS, notes: [note('training-days', 'Now trains Tuesday and Friday.', 'user')] } });
  expect((await noteRow(t, profileId, 'training-days'))).toMatchObject({ text: 'Now trains Tuesday and Friday.', source: 'user' });

  // A note they removed stays removed until they bring it up again.
  await viewer.mutation(api.reedEngineWrites.removeMyNote, { key: 'left-knee' });
  await t.mutation(internal.reedEngineWrites.saveReflection, reflection(profileId, [{ key: 'left-knee', text: 'Knee niggle.' }]));
  await t.mutation(internal.reedEngineWrites.applyQuietEffects, { profileId, effects: { ...NO_EFFECTS, notes: [note('left-knee', 'Knee niggle, inferred.', 'inferred')] } });
  expect((await noteRow(t, profileId, 'left-knee'))).toMatchObject({ status: 'retired', retiredBy: 'person' });
  await t.mutation(internal.reedEngineWrites.applyQuietEffects, { profileId, effects: { ...NO_EFFECTS, notes: [note('left-knee', 'Knee is acting up again, they said.', 'user')] } });
  expect((await noteRow(t, profileId, 'left-knee'))).toMatchObject({ status: 'active', text: 'Knee is acting up again, they said.' });

  const known = await viewer.query(api.reedEngineWrites.whatReedKnows, {});
  expect(known.current.map(row => [row.key, row.origin])).toEqual(expect.arrayContaining([['left-knee', 'told'], ['training-days', 'told']]));
});

test('a reply that never finishes is failed by its expiry, and only for its own attempt', async () => {
  const { t, profileId, threadId } = await fixture();
  const assistantMessageId = await t.run(ctx => ctx.db.insert('reedMessages', { profileId, threadId, role: 'assistant', source: 'system', content: '', status: 'pending', attempt: 2, createdAt: 2 }));
  await t.mutation(internal.reed.expireAssistantReply, { assistantMessageId, attempt: 1 });
  expect((await t.run(ctx => ctx.db.get(assistantMessageId)))?.status).toBe('pending');
  await t.mutation(internal.reed.expireAssistantReply, { assistantMessageId, attempt: 2 });
  expect((await t.run(ctx => ctx.db.get(assistantMessageId)))?.status).toBe('failed');
});

test('effects are saved with the reply, and a stale attempt saves nothing', async () => {
  const { t, profileId, threadId } = await fixture();
  const { userMessageId, assistantMessageId } = await t.run(async ctx => ({
    userMessageId: await ctx.db.insert('reedMessages', { profileId, threadId, role: 'user', source: 'typed', content: 'I weigh 81.4 now, and my knee hurts.', status: 'sent', createdAt: 2 }),
    assistantMessageId: await ctx.db.insert('reedMessages', { profileId, threadId, role: 'assistant', source: 'system', content: '', status: 'pending', attempt: 2, createdAt: 3 }),
  }));
  const effects = { ...NO_EFFECTS, notes: [note('knee', 'Knee hurts.', 'user')], bodyweight: { kg: 81.4 } };
  const base = { assistantMessageId, threadId, userMessageId, content: 'Noted.', completedAt: 4, effects };
  expect(await t.mutation(internal.reed.completeAssistantMessage, { ...base, attempt: 1 })).toMatchObject({ status: 'stale' });
  expect(await noteRow(t, profileId, 'knee')).toBeNull();
  expect(await t.mutation(internal.reed.completeAssistantMessage, { ...base, attempt: 2 })).toMatchObject({ status: 'completed' });
  expect(await noteRow(t, profileId, 'knee')).toMatchObject({ text: 'Knee hurts.' });
  const weights = await t.run(ctx => ctx.db.query('bodyMeasurements').withIndex('by_profile_id_and_observed_at', q => q.eq('profileId', profileId)).take(5));
  expect(weights).toMatchObject([{ value: 81.4, source: 'reed', unit: 'kg' }]);
});

test('a job is claimed once, and a run that dies is failed when its lease runs out', async () => {
  const { t, profileId, threadId } = await fixture();
  vi.setSystemTime(1_000_000);
  const jobId = await t.run(ctx => ctx.db.insert('reedEngineJobs', { profileId, threadId, kind: 'analysis', title: 'Weekday patterns', brief: 'Look at weekdays.', status: 'queued', createdAt: 1, updatedAt: 1 }));
  const claimed = await t.mutation(internal.reedEngineWrites.claimJob, { jobId });
  expect(claimed).toMatchObject({ status: 'running' });
  expect(await t.mutation(internal.reedEngineWrites.claimJob, { jobId })).toBeNull();
  expect(await t.query(internal.reedEngineWrites.checkJob, { profileId })).toMatchObject({ ok: true });

  await t.mutation(internal.reedEngineWrites.expireJob, { jobId });
  expect((await t.run(ctx => ctx.db.get(jobId)))?.status).toBe('running');
  vi.setSystemTime((claimed?.leaseUntil ?? 0) + 1);
  await t.mutation(internal.reedEngineWrites.expireJob, { jobId });
  expect((await t.run(ctx => ctx.db.get(jobId)))?.status).toBe('failed');
  const posted = await t.run(ctx => ctx.db.query('reedMessages').withIndex('by_profile_id_and_client_nonce', q => q.eq('profileId', profileId).eq('clientNonce', `job:${jobId}:failed`)).first());
  expect(posted?.content).toMatch(/Weekday patterns/);
});

test('deleting the account deletes what Reed wrote down and his pending work', async () => {
  const { t, profileId, threadId } = await fixture();
  await t.mutation(internal.reedEngineWrites.applyQuietEffects, { profileId, effects: { ...NO_EFFECTS, notes: [note('knee', 'Knee hurts.', 'user')] } });
  await t.run(ctx => ctx.db.insert('reedEngineJobs', { profileId, threadId, kind: 'research', title: 'x', brief: 'y', status: 'done', createdAt: 1, updatedAt: 1 }));
  await t.run(ctx => ctx.db.insert('reedJournalEntries', { profileId, day: '2026-10-12', text: 'Talked about the knee.', sourceThroughAt: 1, createdAt: 1, updatedAt: 1 }));
  await t.mutation(internal.reedEngineWrites.applyQuietEffects, { profileId, effects: { ...NO_EFFECTS, retire: [{ key: 'knee', reason: 'healed', past: true }] } });
  await t.mutation(internal.profiles.deleteByAuthUserId, { authUserId: 'test|viewer' });
  expect(await t.run(ctx => ctx.db.query('reedJournalEntries').take(5))).toHaveLength(0);
  expect(await t.run(ctx => ctx.db.query('reedMemoryNotes').take(5))).toHaveLength(0);
  expect(await t.run(ctx => ctx.db.query('beliefs').take(5))).toHaveLength(0);
  expect(await t.run(ctx => ctx.db.query('personModels').take(5))).toHaveLength(0);
  expect(await t.run(ctx => ctx.db.query('reedEngineJobs').take(5))).toHaveLength(0);
});

test('notes can become history, short-lived ones end on their own, and recall finds the past', async () => {
  const { t, viewer, profileId } = await fixture();
  vi.setSystemTime(Date.parse('2026-10-14T10:00:00Z'));
  await t.mutation(internal.reedEngineWrites.applyQuietEffects, { profileId, effects: { ...NO_EFFECTS, notes: [
    note('left-knee', 'Patellar tendon pain in the left knee when running downhill.', 'user'),
    note('trip-lisbon', 'In Lisbon this week, hotel gym only.', 'user', { until: '2026-10-12' }),
  ] } });
  expect(await noteRow(t, profileId, 'left-knee')).toMatchObject({ asOf: '2026-10-14' });
  // The knee healed: it becomes history, not deleted.
  await t.mutation(internal.reedEngineWrites.applyQuietEffects, { profileId, effects: { ...NO_EFFECTS, retire: [{ key: 'left-knee', reason: 'Healed by June.', past: true }] } });
  expect(await noteRow(t, profileId, 'left-knee')).toMatchObject({ status: 'past' });
  // The trip ended two days ago: not carried any more, even before cleanup.
  const memory = await t.query(internal.reedEngineData.loadMemory, { profileId, now: Date.now() });
  expect(memory.notes.map(row => row.key)).toEqual([]);
  expect(memory.pastNoteCount).toBe(2);
  // Reflection's cleanup marks it past for good.
  await t.mutation(internal.reedEngineWrites.saveReflection, reflection(profileId, []));
  expect(await noteRow(t, profileId, 'trip-lisbon')).toMatchObject({ status: 'past' });

  const recalled = await t.query(internal.reedEngineData.recall, { profileId, query: 'knee' });
  expect(recalled.pastNotes.map(row => row.key)).toEqual(['left-knee']);
  const known = await viewer.query(api.reedEngineWrites.whatReedKnows, {});
  expect(known.past.map(row => row.key).sort()).toEqual(['left-knee', 'trip-lisbon']);
});

test('reflection merges near-duplicate notes and keeps "they said" when either was theirs', async () => {
  const { t, profileId } = await fixture();
  await t.mutation(internal.reedEngineWrites.applyQuietEffects, { profileId, effects: { ...NO_EFFECTS, notes: [note('left-knee', 'Left knee hurts.', 'user'), note('left-knee-patellar-tendon', 'Patellar tendon, flares with jumping.', 'inferred')] } });
  await t.mutation(internal.reedEngineWrites.saveReflection, { ...reflection(profileId, []), merges: [{ keep: 'left-knee-patellar-tendon', drop: ['left-knee'], text: 'Left knee: patellar tendon pain, flares with jumping.' }] });
  expect(await noteRow(t, profileId, 'left-knee-patellar-tendon')).toMatchObject({ status: 'active', source: 'user', text: 'Left knee: patellar tendon pain, flares with jumping.' });
  expect(await noteRow(t, profileId, 'left-knee')).toMatchObject({ status: 'retired', retiredReason: 'Merged into left-knee-patellar-tendon.' });
});

test('swearing and Relentless need consent, which is recorded with every change', async () => {
  const { t, viewer, profileId } = await fixture();
  await expect(viewer.mutation(api.coaching.updateMyAgreement, { language: 'swearing' })).rejects.toThrow(/consent/);
  const before = await viewer.query(api.coaching.getMyAgreement, {});
  expect(before).toMatchObject({ setByPerson: false, consent: { swearing: false } });
  await viewer.mutation(api.coaching.updateMyAgreement, { language: 'swearing', push: 3, consentVersion: before.consent.version });
  await viewer.mutation(api.coaching.updateMyAgreement, { depth: 2 });
  const after = await viewer.query(api.coaching.getMyAgreement, {});
  expect(after).toMatchObject({ push: 3, language: 'swearing', depth: 2, setByPerson: true, consent: { swearing: true, relentless: true } });
  const changes = await t.run(ctx => ctx.db.query('coachingAgreementChanges').withIndex('by_profile_id_and_at', q => q.eq('profileId', profileId)).collect());
  expect(changes).toHaveLength(2);
  expect(changes[0]).toMatchObject({ consentVersion: before.consent.version, after: { language: 'swearing', push: 3 } });
  await expect(viewer.mutation(api.coaching.updateMyAgreement, { push: 2, consentVersion: 'old-wording' })).rejects.toThrow(/out of date/);
});

test('a day of talk becomes one journal entry, written by the last write scheduled that day', async () => {
  const { t, profileId, threadId } = await fixture();
  const at = (time: string) => Date.parse(`2026-10-12T${time}:00Z`);
  await t.run(async ctx => {
    await ctx.db.insert('reedMessages', { profileId, threadId, role: 'user', source: 'typed', content: 'Knee is sore again.', status: 'sent', createdAt: at('08:00'), completedAt: at('08:00') });
    await ctx.db.insert('reedMessages', { profileId, threadId, role: 'assistant', source: 'system', content: 'Skip the run, bike instead.', status: 'sent', createdAt: at('08:01'), completedAt: at('08:01') });
    await ctx.db.insert('reedMessages', { profileId, threadId, role: 'user', source: 'typed', content: 'Did the bike.', status: 'sent', createdAt: at('19:00'), completedAt: at('19:00') });
  });
  // The write scheduled after the morning stands down; the evening one covers the whole day.
  expect(await t.query(internal.reedMemoryData.loadJournalDay, { profileId, afterMessageAt: at('08:01') })).toBeNull();
  const day = await t.query(internal.reedMemoryData.loadJournalDay, { profileId, afterMessageAt: at('19:00') });
  expect(day).toMatchObject({ day: '2026-10-12', weekday: 'Monday' });
  expect(day?.messages.map(message => message.content)).toEqual(['Knee is sore again.', 'Skip the run, bike instead.', 'Did the bike.']);
  await t.mutation(internal.reedMemoryData.saveJournalEntry, { profileId, day: '2026-10-12', text: 'Knee sore; swapped the run for the bike.', throughAt: at('19:00') });
  const memory = await t.query(internal.reedEngineData.loadMemory, { profileId, now: at('20:00') });
  expect(memory.journal).toEqual([{ day: '2026-10-12', weekday: 'Monday', text: 'Knee sore; swapped the run for the bike.' }]);
  expect((await t.query(internal.reedEngineData.recall, { profileId, query: 'bike' })).journal).toEqual([{ day: '2026-10-12', text: 'Knee sore; swapped the run for the bike.' }]);
});

test('earlier photos stay in history as one line, and body photos only as "sent a progress photo"', async () => {
  const { t, profileId, threadId } = await fixture();
  const ids = await t.run(async ctx => {
    const messageId = await ctx.db.insert('reedMessages', { profileId, threadId, role: 'user', source: 'typed', content: 'Look', status: 'sent', createdAt: 1 });
    const storageId = await ctx.storage.store(new Blob(['x']));
    const scale = await ctx.db.insert('reedMessageAttachments', { messageId, threadId, profileId, storageId, mediaType: 'image/jpeg', kind: 'image', status: 'analyzed', sortOrder: 0, createdAt: 1, updatedAt: 1 });
    const body = await ctx.db.insert('reedMessageAttachments', { messageId, threadId, profileId, storageId, mediaType: 'image/jpeg', kind: 'image', status: 'analyzed', sortOrder: 1, createdAt: 1, updatedAt: 1 });
    await ctx.db.insert('reedImageAnalyses', { attachmentId: scale, messageId, profileId, status: 'analyzed', narrative: 'data screen: A bathroom scale. Shows: 81.2 kg', imageKind: 'data_screen', extracted: '81.2 kg', sensitive: false, modelName: 'm', modelProvider: 'p', createdAt: 1, updatedAt: 1 });
    await ctx.db.insert('reedImageAnalyses', { attachmentId: body, messageId, profileId, status: 'analyzed', narrative: 'body: shirtless mirror photo', imageKind: 'body', sensitive: true, modelName: 'm', modelProvider: 'p', createdAt: 1, updatedAt: 1 });
    return { messageId, scale, body };
  });
  const lines = await t.run(async ctx => {
    const { photoLines } = await import('./reed');
    return await photoLines(ctx, (await ctx.db.get(ids.messageId))!);
  });
  expect(lines).toEqual([`sent a photo photo-${ids.scale}: data screen: A bathroom scale. Shows: 81.2 kg`, `sent a progress photo photo-${ids.body}`]);
  // A second look is only possible for this person's own photos.
  expect(await t.query(internal.reed.loadOwnPhoto, { profileId, attachmentId: ids.scale })).toMatchObject({ mediaType: 'image/jpeg' });
  const stranger = await t.run(ctx => ctx.db.insert('profiles', { authUserId: 'x', email: 'x@example.test', updatedAt: 1 }));
  expect(await t.query(internal.reed.loadOwnPhoto, { profileId: stranger, attachmentId: ids.scale })).toBeNull();
});
