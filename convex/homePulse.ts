import type { GoalProgress } from './goals';

/** The open goal closest to done, for the pulse ring: a journey's number not yet reached, or a running commitment that counts itself. */
export function selectNearestGoal(goals: Array<Pick<GoalProgress, 'key' | 'kind' | 'title' | 'status' | 'current' | 'goal' | 'unit'>>) {
  let nearest: { key: string; label: string; current: number; goal: number; unit: string } | null = null;
  for (const item of goals) {
    if (item.kind === 'journey' ? item.status !== 'open' : item.status !== 'active') continue;
    const { current, goal } = item;
    if (!Number.isFinite(current) || !Number.isFinite(goal) || current <= 0 || goal <= 0) continue;
    if (!nearest || current / goal > nearest.current / nearest.goal) nearest = { key: item.key, label: item.title, current, goal, unit: item.unit };
  }
  return nearest;
}
