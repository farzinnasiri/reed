import { v, type Infer } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { requireViewerProfile } from '../profiles';

/**
 * A phone logs a workout ahead of the backend and sends its changes in order when it can
 * (`components/workout/workout-outbox.ts`). Each carries the phone, its place in line and when it was
 * made, so one sent twice counts once and a set keeps the time it was done.
 */
export const syncValidator = v.object({ at: v.number(), deviceId: v.string(), seq: v.number() });

const DEVICE_KEPT_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_DEVICES = 200;
/** A phone's clock can run a little ahead; further than this it is wrong, and the backend's own time is used. */
const CLOCK_AHEAD_MS = 2 * 60 * 1000;

/** Applies a change once, as of when it was made. Null when it was already applied. */
export async function applyWorkoutChange<Result>(
  ctx: MutationCtx,
  sync: Infer<typeof syncValidator> | undefined,
  apply: (profile: Doc<'profiles'>, at: number) => Promise<Result>,
): Promise<Result | null> {
  const profile = await requireViewerProfile(ctx);
  const now = Date.now();
  if (!sync) return await apply(profile, now);
  const device = await ctx.db
    .query('workoutDevices')
    .withIndex('by_profile_id_and_device_id', q => q.eq('profileId', profile._id).eq('deviceId', sync.deviceId))
    .unique();
  if (device && device.lastSeq >= sync.seq) return null;
  if (device) await ctx.db.patch(device._id, { lastSeq: sync.seq, updatedAt: now });
  else {
    await ctx.db.insert('workoutDevices', { deviceId: sync.deviceId, lastSeq: sync.seq, profileId: profile._id, updatedAt: now });
    const devices = await ctx.db.query('workoutDevices').withIndex('by_profile_id_and_device_id', q => q.eq('profileId', profile._id)).take(MAX_DEVICES);
    for (const old of devices) if (old.updatedAt < now - DEVICE_KEPT_MS) await ctx.db.delete(old._id);
  }
  return await apply(profile, sync.at <= now + CLOCK_AHEAD_MS ? sync.at : now);
}

/** How far each phone's changes have been applied. */
export async function readSynced(ctx: QueryCtx, profileId: Id<'profiles'>) {
  const devices = await ctx.db.query('workoutDevices').withIndex('by_profile_id_and_device_id', q => q.eq('profileId', profileId)).take(MAX_DEVICES);
  return Object.fromEntries(devices.map(device => [device.deviceId, device.lastSeq]));
}
