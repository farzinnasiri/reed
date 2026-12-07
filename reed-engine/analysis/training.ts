// Deterministic training analyses. The model asks for one by name; the numbers are computed
// here, in code, so Reed never estimates arithmetic over a long history.

export type AnalysisSession = { id: string; startedAt: number; endedAt: number | null; minutes: number | null };
export type AnalysisSet = {
  at: number;
  sessionId: string | null;
  exercise: string;
  warmup: boolean;
  /** Kilograms, using effective load for bodyweight exercises when known. */
  loadKg: number | null;
  reps: number | null;
  rpe: number | null;
};

type Local = { day: number; weekday: number; hour: number };
type LocalTimeFn = (timestamp: number) => Local;

const DAY_MS = 86_400_000;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const round = (value: number, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits;
const isoDay = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
const median = (values: number[]) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const mean = (values: number[]) => values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;

/** Monday of the local week containing `day`, as a day number. */
function weekStart(local: Local) {
  return local.day - local.weekday;
}

export function weeklyLoad(sessions: AnalysisSession[], sets: AnalysisSet[], local: LocalTimeFn) {
  const weeks = new Map<number, { sessions: number; sets: number; hardSets: number; minutes: number }>();
  const bucket = (timestamp: number) => {
    const key = weekStart(local(timestamp));
    let week = weeks.get(key);
    if (!week) weeks.set(key, week = { sessions: 0, sets: 0, hardSets: 0, minutes: 0 });
    return week;
  };
  for (const session of sessions) {
    const week = bucket(session.startedAt);
    week.sessions += 1;
    week.minutes += session.minutes ?? 0;
  }
  for (const set of sets) {
    if (set.warmup) continue;
    const week = bucket(set.at);
    week.sets += 1;
    if (set.rpe !== null && set.rpe >= 8) week.hardSets += 1;
  }
  const rows = [...weeks.entries()].sort(([a], [b]) => a - b).map(([start, week]) => ({ weekOf: isoDay(start), ...week, minutes: Math.round(week.minutes) }));
  const setsPerWeek = rows.map(row => row.sets);
  return {
    weeks: rows,
    averages: { sessionsPerWeek: round(mean(rows.map(row => row.sessions)) ?? 0), setsPerWeek: round(mean(setsPerWeek) ?? 0), minutesPerWeek: Math.round(mean(rows.map(row => row.minutes)) ?? 0) },
    note: 'Weeks with nothing logged are absent, not zero-filled. Hard sets count only sets with an effort rating of 8 or more.',
  };
}

export function sessionTimes(sessions: AnalysisSession[], local: LocalTimeFn) {
  const hours = sessions.map(session => {
    const parts = local(session.startedAt);
    return { hour: parts.hour, weekday: parts.weekday };
  });
  const byHour: Record<string, number> = {};
  const byWeekday: Record<string, number> = {};
  for (const entry of hours) {
    byHour[`${String(entry.hour).padStart(2, '0')}:00`] = (byHour[`${String(entry.hour).padStart(2, '0')}:00`] ?? 0) + 1;
    byWeekday[WEEKDAYS[entry.weekday]] = (byWeekday[WEEKDAYS[entry.weekday]] ?? 0) + 1;
  }
  const typical = median(hours.map(entry => entry.hour));
  const withinHour = typical === null ? 0 : hours.filter(entry => Math.abs(entry.hour - typical) <= 1).length;
  return {
    sessionCount: sessions.length,
    typicalStartHour: typical,
    shareWithinAnHourOfTypical: sessions.length ? round(withinHour / sessions.length * 100, 0) : null,
    byHour,
    byWeekday,
  };
}

export function intensityBySetOrder(sets: AnalysisSet[]) {
  // Each set is compared with the best load of the same exercise in the same session, so a curl
  // after a deadlift doesn't read as fading. Order is the set's position within that exercise.
  const groups = new Map<string, AnalysisSet[]>();
  for (const set of sets) {
    if (set.warmup || !set.sessionId) continue;
    const key = `${set.sessionId}|${set.exercise}`;
    const list = groups.get(key) ?? [];
    list.push(set);
    groups.set(key, list);
  }
  type Bucket = { rpe: number[]; relativeLoad: number[] };
  const empty = (): { first: Bucket; middle: Bucket; last: Bucket } => ({ first: { rpe: [], relativeLoad: [] }, middle: { rpe: [], relativeLoad: [] }, last: { rpe: [], relativeLoad: [] } });
  const overall = empty();
  const byExercise = new Map<string, { buckets: ReturnType<typeof empty>; sessions: Set<string>; bestSetFirst: number }>();
  for (const [key, list] of groups) {
    if (list.length < 3) continue;
    list.sort((a, b) => a.at - b.at);
    const exercise = list[0].exercise;
    const entry = byExercise.get(exercise) ?? { buckets: empty(), sessions: new Set<string>(), bestSetFirst: 0 };
    entry.sessions.add(key.split('|')[0]);
    const loads = list.map(set => set.loadKg).filter((load): load is number => load !== null);
    const max = loads.length ? Math.max(...loads) : 0;
    let bestIndex = -1;
    list.forEach((set, index) => {
      const third = index < list.length / 3 ? 'first' : index < (2 * list.length) / 3 ? 'middle' : 'last';
      for (const target of [overall, entry.buckets]) {
        if (set.rpe !== null) target[third].rpe.push(set.rpe);
        if (set.loadKg !== null && max > 0) target[third].relativeLoad.push(set.loadKg / max);
      }
      if (bestIndex < 0 && set.loadKg !== null && set.loadKg === max) bestIndex = index;
    });
    if (bestIndex >= 0 && bestIndex < list.length / 3) entry.bestSetFirst += 1;
    byExercise.set(exercise, entry);
  }
  const summarize = (bucket: Bucket) => ({
    averageEffort: mean(bucket.rpe) === null ? null : round(mean(bucket.rpe)!),
    averageLoadVsBestSetOfThatExercise: mean(bucket.relativeLoad) === null ? null : `${round(mean(bucket.relativeLoad)! * 100, 0)}%`,
    sets: bucket.relativeLoad.length,
  });
  const exercises = [...byExercise.entries()]
    .sort((a, b) => b[1].sessions.size - a[1].sessions.size)
    .slice(0, 12)
    .map(([exercise, entry]) => ({
      exercise,
      sessions: entry.sessions.size,
      firstThird: summarize(entry.buckets.first),
      lastThird: summarize(entry.buckets.last),
      sessionsWhereTheHeaviestSetCameFirst: `${round(entry.bestSetFirst / entry.sessions.size * 100, 0)}%`,
    }));
  return {
    exercisesCounted: byExercise.size,
    allExercises: { firstThird: summarize(overall.first), middleThird: summarize(overall.middle), lastThird: summarize(overall.last) },
    byExercise: exercises,
    note: 'Within each exercise in each session (three or more working sets). Effort only where it was rated.',
  };
}

export function exerciseFrequency(sets: AnalysisSet[], local: LocalTimeFn) {
  const exercises = new Map<string, { sets: number; sessions: Set<string>; last: number }>();
  for (const set of sets) {
    if (set.warmup) continue;
    const entry = exercises.get(set.exercise) ?? { sets: 0, sessions: new Set<string>(), last: 0 };
    entry.sets += 1;
    entry.sessions.add(set.sessionId ?? `quick:${set.at}`);
    entry.last = Math.max(entry.last, set.at);
    exercises.set(set.exercise, entry);
  }
  return [...exercises.entries()]
    .map(([exercise, entry]) => ({ exercise, sessions: entry.sessions.size, sets: entry.sets, lastDone: isoDay(local(entry.last).day) }))
    .sort((a, b) => b.sessions - a.sessions || b.sets - a.sets)
    .slice(0, 40);
}

export function consistency(sessions: AnalysisSession[], sets: AnalysisSet[], local: LocalTimeFn, range: { startDay: number; endDay: number }, today: number) {
  const days = new Set<number>();
  for (const session of sessions) days.add(local(session.startedAt).day);
  for (const set of sets) if (!set.sessionId) days.add(local(set.at).day);
  const sorted = [...days].sort((a, b) => a - b);
  let longestGap = 0;
  for (let index = 1; index < sorted.length; index += 1) longestGap = Math.max(longestGap, sorted[index] - sorted[index - 1] - 1);
  const weeks = Math.max(1, Math.ceil((range.endDay - range.startDay + 1) / 7));
  const weekKeys = new Set(sorted.map(day => Math.floor((day - range.startDay) / 7)));
  return {
    activeDays: sorted.length,
    activeDaysPerWeek: round(sorted.length / weeks),
    weeksWithActivity: `${weekKeys.size} of ${weeks}`,
    longestGapDays: longestGap,
    daysSinceLastActivity: sorted.length ? today - sorted[sorted.length - 1] : null,
    lastActiveDay: sorted.length ? isoDay(sorted[sorted.length - 1]) : null,
    note: 'Counts days with a logged session, a quick log, or an activity they told you about (otherActivities). Practices nobody mentioned are invisible here.',
  };
}
