import { sessionDurationSeconds } from '../domains/workout/session-duration';
import { v } from 'convex/values';
import { internalQuery } from './_generated/server';
import type { Doc } from './_generated/dataModel';
import { loadProfileTimeZone } from './profileTimeZone';
import { SPEAKING_GATE_SOURCE } from './speakingGate';
import { listGoalProgress } from './goals';

const HISTORY_WINDOW_MS = 28 * 24 * 60 * 60 * 1000;
const SESSION_LIMIT = 12;
const GOAL_LIMIT = 8;
/** Messages Reed sent first: the speaking gate, and the poll and post-workout path it replaced. */
const PROACTIVE_SOURCES = new Set([SPEAKING_GATE_SOURCE, 'coach_outreach_agent', 'session_feedback_agent']);

export const snapshot = internalQuery({
  args: { profileId: v.id('profiles') },
  handler: async (ctx, args) => {
    const now = Date.now();
    const historyStart = now - HISTORY_WINDOW_MS;
    const [profile, trainingProfile, journey, sessions, goals, recentOutbound] = await Promise.all([
      ctx.db.get(args.profileId),
      ctx.db.query('trainingProfiles').withIndex('by_profile_id', q => q.eq('profileId', args.profileId)).unique(),
      ctx.db
        .query('reedJourneySnapshots')
        .withIndex('by_profile_id_and_created_at', q => q.eq('profileId', args.profileId))
        .order('desc')
        .first(),
      ctx.db
        .query('liveSessions')
        .withIndex('by_profile_id_and_status_and_started_at', q =>
          q.eq('profileId', args.profileId).eq('status', 'ended').gte('startedAt', historyStart),
        )
        .order('desc')
        .take(SESSION_LIMIT),
      listGoalProgress(ctx, args.profileId, now, ['active']),
      ctx.db
        .query('outboundMessages')
        .withIndex('by_profile_id_and_created_at', q => q.eq('profileId', args.profileId))
        .order('desc')
        .take(5),
    ]);
    if (!profile) return null;

    return {
      journeyContext: journey?.renderedContext ?? null,
      now,
      timeZone: await loadProfileTimeZone(ctx, args.profileId),
      profile: {
        displayName: profile.displayName ?? null,
        onboardingCompletedAt: profile.onboardingCompletedAt ?? null,
      },
      profileId: args.profileId,
      recentCoachOutreach: recentOutbound
        .filter(message => PROACTIVE_SOURCES.has(message.source))
        .map(message => ({
          createdAt: message.createdAt,
          kind: message.kind,
          scheduledFor: message.scheduledFor,
          status: message.status,
        })),
      sessions: sessions.map(sessionSummary),
      // What they're working toward, counted from their logs: journey numbers and self-counting commitments.
      goals: goals.filter(goal => goal.status === 'open' || goal.status === 'active').slice(0, GOAL_LIMIT).map(goal => ({
        endsOn: goal.endsOn,
        kind: goal.kind,
        progress: goal.label,
        title: goal.title,
      })),
      trainingProfile: trainingProfile ? { onboarding: trainingProfile.onboarding } : null,
      windowDays: Math.round(HISTORY_WINDOW_MS / (24 * 60 * 60 * 1000)),
    };
  },
});

function sessionSummary(session: Doc<'liveSessions'>) {
  return {
    durationMinutes: session.endedAt ? Math.max(1, Math.round(sessionDurationSeconds(session, session.endedAt) / 60)) : null,
    endedAt: session.endedAt ?? null,
    startedAt: session.startedAt,
    userNotes: session.userNotes ?? null,
  };
}
