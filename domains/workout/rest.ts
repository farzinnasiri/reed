export type RestProcessLike = {
  durationSeconds: number;
  isRunning: boolean;
  remainingSeconds: number;
  startedAt: number | null;
};

export function getRestSnapshot(process: RestProcessLike, now = Date.now()) {
  const remainingSeconds = getRemainingSeconds(process, now);

  return {
    durationSeconds: process.durationSeconds,
    isComplete: remainingSeconds === 0,
    isRunning: process.isRunning && remainingSeconds > 0,
    remainingSeconds,
    startedAt: process.startedAt,
  };
}

function getRemainingSeconds(process: RestProcessLike, now = Date.now()) {
  if (!process.isRunning || process.startedAt === null) {
    return clampSeconds(process.remainingSeconds);
  }

  const elapsedSeconds = Math.max(0, Math.floor((now - process.startedAt) / 1000));
  return clampSeconds(process.remainingSeconds - elapsedSeconds);
}

export const MIN_REST_SECONDS = 15;
export const MAX_REST_SECONDS = 600;

export function clampSeconds(value: number, min = 0, max = MAX_REST_SECONDS) {
  return Math.max(min, Math.min(max, Math.round(value)));
}

/** Stable deadline shared by countdowns and OS alerts; paused timers have no deadline. */
export function getRestDeadline(process: RestProcessLike) {
  return process.isRunning && process.startedAt !== null
    ? process.startedAt + process.remainingSeconds * 1000
    : null;
}
