import type { RecipeFieldDefinition } from './recipes';
export type LiveCardioProcessLike = {
  elapsedSeconds: number;
  isRunning: boolean;
  lastResumedAt: number | null;
};

export function getLiveCardioSnapshot(process: LiveCardioProcessLike, now = Date.now()) {
  const elapsedSeconds = getLiveCardioElapsedSeconds(process, now);

  return {
    elapsedSeconds,
    isRunning: process.isRunning,
  };
}

export function getLiveCardioElapsedSeconds(process: LiveCardioProcessLike, now = Date.now()) {
  if (!process.isRunning || process.lastResumedAt === null) {
    return clampLiveCardioSeconds(process.elapsedSeconds);
  }

  const runningDelta = Math.max(0, Math.floor((now - process.lastResumedAt) / 1000));
  return clampLiveCardioSeconds(process.elapsedSeconds + runningDelta);
}

export function clampLiveCardioSeconds(value: number, max = 86_400) {
  return Math.max(0, Math.min(max, Math.round(value)));
}

/** A tracked live-cardio value as the cardio card shows it: "3.20 km", "12 floors". */
export function formatLiveCardioMetric(field: Pick<RecipeFieldDefinition, 'unit'>, value: number) {
  const rounded = roundLiveCardioMetric(value);
  if (field.unit === 'km') return `${rounded.toFixed(2)} km`;
  if (field.unit === 'kg') return `${rounded.toFixed(1)} kg`;
  if (field.unit === 'floors') return `${Math.round(rounded)} floors`;
  if (field.unit === 'km/h') return `${rounded.toFixed(1)} km/h`;
  return `${Math.round(rounded)}s`;
}

export function roundLiveCardioMetric(value: number) {
  return Number.isInteger(value) ? value : Number(value.toFixed(2));
}
