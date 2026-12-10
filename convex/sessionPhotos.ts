import { ConvexError, v } from 'convex/values';
import { mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { requireViewerProfile } from './profiles';

async function requireSession(ctx: MutationCtx | QueryCtx, sessionId: Id<'liveSessions'>) {
  const profile = await requireViewerProfile(ctx);
  const session = await ctx.db.get(sessionId);
  if (!session || session.profileId !== profile._id) throw new ConvexError('Session not found.');
  return session;
}

export const get = query({
  args: { sessionId: v.id('liveSessions') },
  returns: v.union(v.null(), v.object({ url: v.union(v.string(), v.null()) })),
  handler: async (ctx, { sessionId }) => {
    const profile = await requireViewerProfile(ctx);
    const session = await ctx.db.get(sessionId);
    // A workout discarded while its photo is on screen must not crash the screen.
    if (!session) return null;
    if (session.profileId !== profile._id) throw new ConvexError('Session not found.');
    const photo = await ctx.db.query('sessionPhotos').withIndex('by_session_id', q => q.eq('sessionId', sessionId)).unique();
    return photo ? { url: await ctx.storage.getUrl(photo.storageId) } : null;
  },
});

export const generateUploadUrl = mutation({
  args: { sessionId: v.id('liveSessions') },
  returns: v.string(),
  handler: async (ctx, { sessionId }) => {
    await requireSession(ctx, sessionId);
    return await ctx.storage.generateUploadUrl();
  },
});

export const save = mutation({
  args: { sessionId: v.id('liveSessions'), storageId: v.id('_storage') },
  returns: v.null(),
  handler: async (ctx, { sessionId, storageId }) => {
    const session = await requireSession(ctx, sessionId);
    const current = await ctx.db.query('sessionPhotos').withIndex('by_session_id', q => q.eq('sessionId', sessionId)).unique();
    if (current?.storageId === storageId) return null;
    const [meta, existing, chatImage] = await Promise.all([
      ctx.db.system.get(storageId),
      ctx.db.query('sessionPhotos').withIndex('by_storage_id', q => q.eq('storageId', storageId)).first(),
      ctx.db.query('reedMessageAttachments').withIndex('by_storage_id', q => q.eq('storageId', storageId)).first(),
    ]);
    if (!meta || meta.contentType !== 'image/jpeg' || meta.size <= 0 || meta.size > 8 * 1024 * 1024) throw new ConvexError('Choose a JPEG photo smaller than 8 MB.');
    if (existing || chatImage || meta._creationTime < Date.now() - 60 * 60 * 1000) throw new ConvexError('Choose a new photo for this workout.');
    if (current) {
      await ctx.db.patch(current._id, { storageId });
      await ctx.storage.delete(current.storageId);
    } else {
      await ctx.db.insert('sessionPhotos', { sessionId, profileId: session.profileId, storageId });
    }
    return null;
  },
});

export async function deleteSessionPhoto(ctx: MutationCtx, sessionId: Id<'liveSessions'>) {
  const photo = await ctx.db.query('sessionPhotos').withIndex('by_session_id', q => q.eq('sessionId', sessionId)).unique();
  if (photo) {
    await ctx.storage.delete(photo.storageId);
    await ctx.db.delete(photo._id);
  }
}

export const remove = mutation({
  args: { sessionId: v.id('liveSessions') },
  returns: v.null(),
  handler: async (ctx, { sessionId }) => {
    await requireSession(ctx, sessionId);
    await deleteSessionPhoto(ctx, sessionId);
    return null;
  },
});
