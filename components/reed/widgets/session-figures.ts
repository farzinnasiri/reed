type Activity = { countUnit?: string | null; sets: { metrics: Record<string, number>; warmup: boolean }[] };

/** A single counted sport can speak in its own unit. Never add unlike counts together. */
export function sessionFigures(activities: Activity[], sets: number, reps: number, loadKg: number) {
  const logged = activities.filter(item => item.sets.length > 0);
  const unit = logged[0]?.countUnit;
  const figures: { label: string; value: number }[] = [];
  if (unit && logged.every(item => item.countUnit === unit)) {
    const count = logged.flatMap(item => item.sets).reduce((sum, set) =>
      set.warmup ? sum : sum + (set.metrics[unit] ?? 0), 0);
    if (count > 0) figures.push({ label: unit, value: count });
  }
  if (sets > 0 && (!figures.length || sets > 1)) figures.push({ label: sets === 1 ? 'set' : 'sets', value: sets });
  if (Math.round(reps) > 0) figures.push({ label: 'reps', value: Math.round(reps) });
  if (Math.round(loadKg) > 0) figures.push({ label: 'kg moved', value: Math.round(loadKg) });
  return figures.slice(0, 3);
}
