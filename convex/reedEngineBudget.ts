// How long each kind of engine run may take, end to end. Convex kills a Node action at 10
// minutes; every budget here leaves room under that. If a run dies anyway (a deploy, a crash),
// the expiry scheduled with it fails the reply or job so the person isn't left waiting.

export type ReplySurface = 'chat' | 'workout' | 'intake';

export const REPLY_BUDGET_MS: Record<ReplySurface, number> = {
  chat: 240_000,
  workout: 100_000,
  intake: 480_000,
};

export const JOB_BUDGET_MS = 510_000;

/** Slack between a run's own deadline and the expiry that cleans up after it. */
export const EXPIRY_GRACE_MS = 90_000;

export function replySurface(message: { context?: unknown; source: string }): ReplySurface {
  if (message.source === 'shared') return 'intake';
  return message.context ? 'workout' : 'chat';
}
