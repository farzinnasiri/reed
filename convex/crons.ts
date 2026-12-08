import { cronJobs } from 'convex/server';
import { internal } from './_generated/api';

const crons = cronJobs();

crons.interval('reconcile Reed coaching memory', { hours: 12 }, internal.reedCoachingMemoryAgent.reconcileRecentlyChanged, {});
crons.interval('sweep speaking gate triggers', { hours: 1 }, internal.speakingGate.sweep, {});
crons.interval('expire unanswered proactive messages', { hours: 1 }, internal.speakingGate.expireUnansweredCandidates, {});
// Once a day, after midnight UTC: closes commitments whose end date passed on each owner's calendar.
crons.daily('resolve expired commitments', { hourUTC: 0, minuteUTC: 20 }, internal.commitments.resolveExpiredCommitments, {});
crons.interval('send due outbound messages', { minutes: 1 }, internal.outboundMessages.sendDue, {});
crons.interval('send due notifications', { minutes: 1 }, internal.notificationDelivery.sendDueIntents, {});
crons.interval('check notification receipts', { minutes: 15 }, internal.notificationDelivery.checkReceipts, {});

export default crons;
