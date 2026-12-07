// A year in the life of a messy, many-sport person, as training data. Development only: used by
// `devSeed.ts` to give the QA account something hard for Reed to read. Deterministic (fixed
// seed), so a re-seed gives the same year relative to the day it runs.
//
// Who he is: 35, desk job, lifts, swims with a masters group on Tuesdays, runs (and keeps
// trying to train for a half marathon), hikes and climbs on weekends when the weather allows,
// and has wanted a BJJ black belt since a few trial classes. Climbing and BJJ have no exercises
// in the app, so they only show up in his notes.
//
// What the year contains, on purpose:
// - good stretches: steady upper/lower blocks with warm-ups, gradual progression, weekly swims;
// - normal life: missed sessions, short sessions, a forgotten timer, a typo on the scale;
// - common mistakes: back-to-back leg days, a heavy leg day before a long hike, RPE 10 on
//   everything, a six-day split he can't sustain, a running ramp that is far too fast;
// - rare ones: a 2.5-hour "new year" session, training while ill, a big deadlift jump that
//   tweaks his back, running through knee pain, six days in a row;
// - drift: a holiday gap with weight gain, a summer of trips with little lifting, a work slump
//   in early October;
// - now: BJJ has started on Tuesday and Thursday nights (only in his notes), the Tuesday masters
//   swim has quietly stopped, and lifting is down to once or twice a week. This last phase has
//   no end date, so the data always runs up to the day before the seed.

export type PlannedSet = { metrics: Record<string, number>; warmup?: boolean; restSeconds?: number };
export type PlannedExercise = { name: string; sets: PlannedSet[] };
export type PlannedSession = { startedAt: number; minutes: number; note?: string; exercises: PlannedExercise[] };
export type PlannedQuickLog = { at: number; name: string; metrics: Record<string, number> };
export type AthleteYear = { sessions: PlannedSession[]; quickLogs: PlannedQuickLog[]; weights: Array<{ at: number; kg: number }> };

/** Catalogue names used below, with the recipe each must have (some names exist twice). */
export const SEED_EXERCISES: Record<string, string> = {
  'Barbell Back Squat': 'standard_load',
  'Barbell Front Squat': 'standard_load',
  'Barbell Bench Press': 'standard_load',
  'Barbell Deadlift': 'standard_load',
  'Barbell Romanian Deadlift': 'standard_load',
  'Standing Barbell Overhead Press': 'standard_load',
  'Dumbbell Incline Bench Press': 'standard_load',
  'Dumbbell Seated Shoulder Press': 'standard_load',
  'Dumbbell Lateral Raise': 'standard_load',
  'Cable Triceps Pushdown': 'standard_load',
  'Barbell Curl': 'standard_load',
  'Seated Cable Row': 'standard_load',
  'Face Pull': 'standard_load',
  'Cable Lat Pulldown': 'standard_load',
  'Leg Press': 'standard_load',
  'Seated Leg Curl': 'standard_load',
  'Standing Calf Raise': 'standard_load',
  'Goblet Squat': 'standard_load',
  'Dumbbell Walking Lunge': 'standard_load',
  'Pull-Up': 'bodyweight_reps',
  'Weighted Pull-Up': 'added_bodyweight',
  'Dip': 'bodyweight_reps',
  'Push-Up': 'bodyweight_reps',
  'Hanging Leg Raise': 'bodyweight_reps',
  'Bulgarian Split Squat': 'unilateral_reps_pair',
  'One-Arm Dumbbell Row': 'unilateral_load_pair',
  'Dumbbell Single-Leg Romanian Deadlift': 'unilateral_load_pair',
  'Dumbbell Step-Up': 'unilateral_load_pair',
  'Plank': 'hold',
  'Dead Hang': 'hold',
  'Copenhagen Plank': 'unilateral_duration_rpe_pair',
  'Outdoor Run': 'cardio_manual_distance_time_rpe',
  'Swim': 'cardio_manual_distance_time_rpe',
  'Hike': 'cardio_manual_distance_time_rpe',
  'Stationary Bike': 'cardio_live_duration_distance',
};

const ZONE = 'Europe/Rome';
const DAY = 86_400_000;

function rng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function zoneOffsetMinutes(at: number) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(at)).map(part => [part.type, part.value]));
  const local = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
  return Math.round((local - at) / 60_000);
}

/** A local wall-clock time in Rome on a calendar day (days since epoch). */
function at(day: number, hour: number, minute = 0) {
  const guess = day * DAY + (hour * 60 + minute) * 60_000;
  return guess - zoneOffsetMinutes(guess) * 60_000;
}

const iso = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
const dayOf = (isoDate: string) => Math.floor(Date.parse(`${isoDate}T00:00:00Z`) / DAY);
const weekday = (day: number) => (new Date(day * DAY).getUTCDay() + 6) % 7; // Monday 0
const round = (value: number, step: number) => Math.round(value / step) * step;

type Phase = 'routine' | 'holidays' | 'split' | 'flu' | 'running' | 'knee' | 'steady' | 'summer' | 'trip' | 'push' | 'slump' | 'bjj';

const PHASES: Array<[string, Phase]> = [
  ['2025-10-14', 'routine'],   // a new full-body routine, three times a week, Tuesday swims
  ['2025-12-19', 'holidays'],  // almost nothing for three weeks, weight goes up
  ['2026-01-07', 'split'],     // "new year": a six-day split at RPE 10, unsustainable
  ['2026-02-09', 'flu'],       // ill, mostly off, trains once while still coughing
  ['2026-02-23', 'running'],   // half-marathon plan, mileage ramps far too fast, one lift a week
  ['2026-04-13', 'knee'],      // knee flares; running stops; a few half-hearted sessions
  ['2026-05-04', 'steady'],    // the good block: upper/lower, warm-ups, swims, weekend hikes
  ['2026-07-06', 'summer'],    // climbing trips and BJJ trial classes, little lifting
  ['2026-08-08', 'trip'],      // ten days away, nothing logged
  ['2026-08-18', 'summer'],
  ['2026-09-01', 'push'],      // back hard: double days, legs before hikes, six days in a row
  ['2026-10-02', 'slump'],     // work deadline; two sessions, weight creeping up
  ['2026-10-19', 'bjj'],       // BJJ Tue/Thu nights, swims stop, lifting once or twice a week; runs to today
];

function phaseOf(day: number): Phase {
  let phase: Phase = 'routine';
  for (const [start, name] of PHASES) if (day >= dayOf(start)) phase = name;
  return phase;
}

type Lifts = Record<'squat' | 'bench' | 'deadlift' | 'press' | 'row' | 'pullupReps' | 'frontSquat', number>;

export function buildAthleteYear(today: number): AthleteYear {
  const random = rng(20261014);
  const chance = (p: number) => random() < p;
  const between = (low: number, high: number) => low + random() * (high - low);
  // Notes are things he'd only write once; each line is used at most one time.
  const usedNotes = new Set<string>();
  const fresh = (items: string[]) => {
    const left = items.filter(item => !usedNotes.has(item));
    if (!left.length) return undefined;
    const note = left[Math.floor(random() * left.length)];
    usedNotes.add(note);
    return note;
  };

  const sessions: PlannedSession[] = [];
  const quickLogs: PlannedQuickLog[] = [];
  const weights: Array<{ at: number; kg: number }> = [];
  // Working weights (kg) and pull-up reps. They move with the phases.
  const lifts: Lifts = { squat: 80, bench: 70, deadlift: 100, press: 42.5, row: 55, pullupReps: 6, frontSquat: 60 };
  let lastLegDay = -10;

  const start = dayOf('2025-10-14');
  const end = today - 1;

  // Bodyweight follows the story; weigh-ins are irregular and vanish in slumps.
  const weightCurve: Array<[string, number]> = [
    ['2025-10-14', 82.4], ['2025-12-15', 80.9], ['2026-01-06', 84.1], ['2026-02-08', 83.2], ['2026-02-22', 82.0],
    ['2026-04-12', 79.9], ['2026-05-03', 80.6], ['2026-07-05', 78.9], ['2026-08-30', 80.7], ['2026-09-30', 80.1], ['2026-10-13', 81.4], ['2026-11-09', 82.3],
  ];
  const weightOn = (day: number) => {
    for (let index = 1; index < weightCurve.length; index += 1) {
      const [fromIso, from] = weightCurve[index - 1];
      const [toIso, to] = weightCurve[index];
      const a = dayOf(fromIso);
      const b = dayOf(toIso);
      if (day <= b) return from + (to - from) * Math.max(0, (day - a) / (b - a));
    }
    return weightCurve[weightCurve.length - 1][1];
  };

  const warmups = (load: number, step: number) => [0.4, 0.6, 0.8].map(fraction => ({ metrics: { load: Math.max(20, round(load * fraction, step)), reps: fraction < 0.5 ? 8 : fraction < 0.7 ? 5 : 3, rpe: 5 }, warmup: true }));
  const work = (load: number, reps: number, sets: number, rpe: number, options: { step?: number; fade?: boolean; rest?: number } = {}): PlannedSet[] =>
    Array.from({ length: sets }, (_, index) => ({
      metrics: { load: round(load, options.step ?? 2.5), reps: Math.max(1, reps - (options.fade && index >= sets - 1 ? 1 + Math.floor(random() * 2) : 0)), rpe: Math.min(10, round(rpe + (index === sets - 1 ? 0.5 : 0), 0.5)) },
      restSeconds: options.rest ?? 150,
    }));
  const reps = (count: number, sets: number, rpe: number): PlannedSet[] => Array.from({ length: sets }, (_, index) => ({ metrics: { reps: Math.max(1, count - (index > 0 && chance(0.4) ? 1 : 0)), rpe }, restSeconds: 120 }));
  const pair = (load: number, count: number, sets: number, rpe: number): PlannedSet[] => Array.from({ length: sets }, () => ({ metrics: { leftLoad: round(load, 2), rightLoad: round(load, 2), reps: count, rpe }, restSeconds: 90 }));
  const pairReps = (count: number, sets: number, rpe: number): PlannedSet[] => Array.from({ length: sets }, () => ({ metrics: { leftReps: count, rightReps: count, rpe }, restSeconds: 90 }));
  const hold = (seconds: number, sets: number, rpe: number): PlannedSet[] => Array.from({ length: sets }, () => ({ metrics: { duration: Math.round(seconds), rpe }, restSeconds: 60 }));

  const session = (day: number, hour: number, minute: number, minutes: number, exercises: PlannedExercise[], note?: string) => {
    sessions.push({ startedAt: at(day, hour, minute), minutes: Math.round(minutes), exercises, ...(note ? { note } : {}) });
  };
  const swim = (day: number, km: number, pacePer100: number, rpe: number, hour = 20) => quickLogs.push({ at: at(day, hour, 30), name: 'Swim', metrics: { distance: round(km, 0.05), time: Math.round(km * 10 * pacePer100), rpe } });
  const run = (day: number, km: number, pacePerKm: number, rpe: number, hour = 7) => quickLogs.push({ at: at(day, hour, 10), name: 'Outdoor Run', metrics: { distance: round(km, 0.1), time: Math.round(km * pacePerKm), rpe } });
  const hike = (day: number, km: number, hours: number, rpe: number) => quickLogs.push({ at: at(day, 17, 0), name: 'Hike', metrics: { distance: round(km, 0.1), time: Math.round(hours * 3600), rpe } });

  const fullBodyA = (rpe: number, withWarmups: boolean): PlannedExercise[] => [
    { name: 'Barbell Back Squat', sets: [...(withWarmups ? warmups(lifts.squat, 2.5) : []), ...work(lifts.squat, 5, 3, rpe)] },
    { name: 'Barbell Bench Press', sets: [...(withWarmups ? warmups(lifts.bench, 2.5) : []), ...work(lifts.bench, 5, 3, rpe)] },
    { name: 'Seated Cable Row', sets: work(lifts.row, 10, 3, rpe - 0.5, { rest: 90 }) },
    { name: 'Plank', sets: hold(between(45, 70), 2, 7) },
  ];
  const fullBodyB = (rpe: number, withWarmups: boolean): PlannedExercise[] => [
    { name: 'Barbell Deadlift', sets: [...(withWarmups ? warmups(lifts.deadlift, 5) : []), ...work(lifts.deadlift, 5, 2, rpe, { step: 5 })] },
    { name: 'Standing Barbell Overhead Press', sets: work(lifts.press, 6, 3, rpe, { fade: true }) },
    { name: 'Pull-Up', sets: reps(lifts.pullupReps, 3, rpe) },
    { name: 'Dumbbell Walking Lunge', sets: work(16, 10, 2, rpe - 0.5, { step: 2, rest: 90 }) },
  ];
  const upper = (rpe: number): PlannedExercise[] => [
    { name: 'Barbell Bench Press', sets: [...warmups(lifts.bench, 2.5), ...work(lifts.bench, 5, 4, rpe)] },
    { name: 'Weighted Pull-Up', sets: Array.from({ length: 3 }, () => ({ metrics: { addedLoad: round(Math.max(0, (lifts.pullupReps - 8) * 2.5), 2.5), reps: 5, rpe }, restSeconds: 150 })) },
    { name: 'Standing Barbell Overhead Press', sets: work(lifts.press, 6, 3, rpe - 0.5) },
    { name: 'One-Arm Dumbbell Row', sets: pair(round(lifts.row * 0.5, 2), 10, 3, rpe - 0.5) },
    { name: 'Dip', sets: reps(10, 2, 7.5) },
  ];
  const lower = (rpe: number, front = false): PlannedExercise[] => [
    front
      ? { name: 'Barbell Front Squat', sets: [...warmups(lifts.frontSquat, 2.5), ...work(lifts.frontSquat, 5, 3, rpe)] }
      : { name: 'Barbell Back Squat', sets: [...warmups(lifts.squat, 2.5), ...work(lifts.squat, 5, 4, rpe)] },
    { name: 'Barbell Romanian Deadlift', sets: work(lifts.deadlift * 0.7, 8, 3, rpe - 0.5) },
    { name: 'Bulgarian Split Squat', sets: pairReps(8, 2, 8) },
    { name: 'Standing Calf Raise', sets: work(60, 12, 3, 8, { rest: 60 }) },
    { name: 'Hanging Leg Raise', sets: reps(10, 2, 7.5) },
  ];
  const push = (rpe: number): PlannedExercise[] => [
    { name: 'Barbell Bench Press', sets: work(lifts.bench, 6, 5, rpe, { fade: true, rest: 90 }) },
    { name: 'Dumbbell Incline Bench Press', sets: work(lifts.bench * 0.36, 10, 4, rpe, { step: 2, fade: true, rest: 75 }) },
    { name: 'Dumbbell Seated Shoulder Press', sets: work(lifts.press * 0.48, 10, 4, rpe, { step: 2, fade: true, rest: 75 }) },
    { name: 'Dumbbell Lateral Raise', sets: work(10, 15, 4, rpe, { step: 2, rest: 45 }) },
    { name: 'Cable Triceps Pushdown', sets: work(30, 12, 4, rpe, { rest: 45 }) },
  ];
  const pull = (rpe: number): PlannedExercise[] => [
    { name: 'Barbell Deadlift', sets: work(lifts.deadlift, 5, 4, rpe, { step: 5, fade: true, rest: 120 }) },
    { name: 'Pull-Up', sets: reps(lifts.pullupReps, 4, rpe) },
    { name: 'Seated Cable Row', sets: work(lifts.row, 10, 4, rpe, { fade: true, rest: 75 }) },
    { name: 'Face Pull', sets: work(20, 15, 3, rpe, { rest: 45 }) },
    { name: 'Barbell Curl', sets: work(30, 10, 4, rpe, { fade: true, rest: 60 }) },
  ];
  const legs = (rpe: number): PlannedExercise[] => [
    { name: 'Barbell Back Squat', sets: work(lifts.squat, 6, 5, rpe, { fade: true, rest: 120 }) },
    { name: 'Leg Press', sets: work(lifts.squat * 1.8, 12, 4, rpe, { step: 5, rest: 90 }) },
    { name: 'Barbell Romanian Deadlift', sets: work(lifts.deadlift * 0.65, 10, 3, rpe) },
    { name: 'Seated Leg Curl', sets: work(45, 12, 3, rpe, { rest: 60 }) },
    { name: 'Standing Calf Raise', sets: work(70, 15, 4, rpe, { rest: 45 }) },
  ];
  const runnerStrength = (): PlannedExercise[] => [
    { name: 'Goblet Squat', sets: work(28, 10, 3, 7, { step: 2, rest: 75 }) },
    { name: 'Dumbbell Single-Leg Romanian Deadlift', sets: pair(16, 8, 3, 7.5) },
    { name: 'Dumbbell Step-Up', sets: pair(14, 10, 2, 7.5) },
    { name: 'Standing Calf Raise', sets: work(60, 15, 3, 8, { rest: 60 }) },
    { name: 'Copenhagen Plank', sets: Array.from({ length: 2 }, () => ({ metrics: { leftDuration: 25, rightDuration: 20, rpe: 8 }, restSeconds: 60 })) },
  ];
  const climbSupport = (): PlannedExercise[] => [
    { name: 'Pull-Up', sets: reps(lifts.pullupReps, 3, 8) },
    { name: 'Dead Hang', sets: hold(between(35, 55), 3, 8) },
    { name: 'Push-Up', sets: reps(20, 3, 7) },
    { name: 'Face Pull', sets: work(22.5, 15, 3, 7, { rest: 45 }) },
  ];

  const isLegs = (exercises: PlannedExercise[]) => exercises.some(exercise => /Squat|Leg Press|Deadlift|Lunge/.test(exercise.name));
  const progress = (amount: Partial<Lifts>) => { for (const [key, value] of Object.entries(amount)) lifts[key as keyof Lifts] = Math.round((lifts[key as keyof Lifts] + (value ?? 0)) * 10) / 10; };
  const decay = (fraction: number) => { for (const key of ['squat', 'bench', 'deadlift', 'press', 'row', 'frontSquat'] as const) lifts[key] = Math.round(lifts[key] * (1 - fraction) * 10) / 10; };

  // One-off sessions placed outside the daily loop. They're built when the slump ends, from the
  // random state at that point, so seeding on a later day only adds days at the end and doesn't
  // change the year before them. Each uses the lifts he had on its own day.
  let fixedDone = false;
  let newYearLifts: Lifts | null = null;
  const addFixedSessions = () => {
    if (fixedDone) return;
    fixedDone = true;
    // The "new year, new me" session: two and a half hours, no plan, at his post-holiday numbers.
    if (newYearLifts) {
      const later = { ...lifts };
      Object.assign(lifts, newYearLifts);
      sessions.push({
        startedAt: at(dayOf('2026-01-02'), 10, 0),
        minutes: 152,
        note: 'NEW YEAR. Did everything.',
        exercises: [...fullBodyA(9.5, false), ...push(9.5).slice(1, 4), ...pull(9.5).slice(1, 3), { name: 'Stationary Bike', sets: [{ metrics: { duration: 1500, distance: 10.5 } }] }],
      });
      Object.assign(lifts, later);
    }
    // Six days in a row in late September, the last one barely finished.
    for (const [isoDate, exercises, note] of [
      ['2026-09-26', climbSupport(), undefined],
      ['2026-09-27', upper(9), 'Sixth day in a row. Tired but keeping the streak.'],
    ] as Array<[string, PlannedExercise[], string | undefined]>) {
      const d = dayOf(isoDate);
      if (d <= end) session(d, 10, 30, 55, exercises, note);
    }
  };

  let runWeekKm = 0;
  let runWeek = 0;

  for (let day = start; day <= end; day += 1) {
    const phase = phaseOf(day);
    const dow = weekday(day);
    const iso10 = iso(day);
    if (phase === 'bjj') addFixedSessions();

    // Weigh-ins: a few a week when things are going well, rarely otherwise.
    const weighChance = { routine: 0.4, holidays: 0.03, split: 0.5, flu: 0.1, running: 0.3, knee: 0.1, steady: 0.35, summer: 0.12, trip: 0, push: 0.3, slump: 0.08, bjj: 0.1 }[phase];
    if (chance(weighChance)) weights.push({ at: at(day, 7, 40), kg: Math.round((weightOn(day) + between(-0.4, 0.4)) * 10) / 10 });

    if (iso10 === '2025-11-05') weights.push({ at: at(day, 7, 45), kg: 92.4 }); // typo on the scale entry (meant 82.4)

    switch (phase) {
      case 'routine': {
        // Mon/Wed/Fri full body alternating A/B, Tuesday swim. Misses about one session in five.
        if (dow === 1 && chance(0.85)) swim(day, between(1.8, 2.4), 125, 7);
        if ((dow === 0 || dow === 2 || dow === 4) && chance(0.8)) {
          const a = Math.floor((day - start) / 2) % 2 === 0;
          const exercises = a ? fullBodyA(7.5, true) : fullBodyB(7.5, true);
          session(day, 18, 30 + Math.floor(between(0, 25)), between(55, 70), exercises, chance(0.1) ? fresh(['Felt strong today.', 'Short on time, skipped the last set of rows.', 'Shoulder a bit stiff on bench, fine after warm-up.']) : undefined);
          if (isLegs(exercises)) lastLegDay = day;
          progress(a ? { squat: 2.5, bench: 1.25, row: 1 } : { deadlift: 2.5, press: 0.5, pullupReps: chance(0.3) ? 1 : 0 });
        }
        // A rare back-to-back leg day: Friday squats, then a Saturday leg session. Friday is logged
        // even when the usual draw skipped it; built without random draws so the rest of the year
        // stays the same, and without progression (same weights as Wednesday).
        if (iso10 === '2025-11-21' && !sessions.some(planned => planned.startedAt >= at(day, 0))) {
          session(day, 18, 40, 58, [
            { name: 'Barbell Back Squat', sets: [...warmups(lifts.squat, 2.5), ...work(lifts.squat, 5, 3, 8)] },
            { name: 'Barbell Bench Press', sets: [...warmups(lifts.bench, 2.5), ...work(lifts.bench, 5, 3, 7.5)] },
            { name: 'Seated Cable Row', sets: work(lifts.row, 10, 3, 7, { rest: 90 }) },
          ]);
          lastLegDay = day;
        }
        if (iso10 === '2025-11-22') {
          session(day, 10, 15, 50, [{ name: 'Leg Press', sets: work(150, 12, 4, 9) }, { name: 'Dumbbell Walking Lunge', sets: work(20, 12, 3, 9, { step: 2 }) }], 'Extra leg day, friend dragged me along.');
          lastLegDay = day;
        }
        if (dow === 6 && chance(0.25)) hike(day, between(9, 14), between(3, 4.5), 6);
        if (dow === 5 && chance(0.3)) run(day, between(5, 7), 345, 7, 9);
        break;
      }
      case 'holidays': {
        decay(0.012);
        if (iso10 === '2025-12-27') run(day, 5.2, 372, 8, 11);
        if (iso10 === '2026-01-02') newYearLifts = { ...lifts }; // the "NEW YEAR" session (see addFixedSessions)
        break;
      }
      case 'split': {
        // Six days a week, push/pull/legs twice, everything to failure, no warm-ups.
        if (dow === 6) { if (chance(0.3)) swim(day, 1.5, 135, 8, 11); break; }
        const cycle = ['push', 'pull', 'legs', 'push', 'pull', 'legs'][dow];
        // Twice he moves Saturday's legs to Tuesday and trains legs two days running.
        const doubledLegs = iso10 === '2026-01-13' || iso10 === '2026-01-27';
        const type = doubledLegs ? 'legs' : cycle;
        if (chance(doubledLegs ? 1 : 0.82)) {
          const exercises = type === 'push' ? push(9.5) : type === 'pull' ? pull(9.5) : legs(9.5);
          const note = doubledLegs ? 'Legs again, missed it on the weekend so doubling up.'
            : chance(0.12) ? fresh(['Wrecked. Everything to failure like the program says.', 'Elbows achy from all the pressing.', 'Up at 6 for this. Tired all day.', 'No time for warm-up, went straight in.']) : undefined;
          session(day, chance(0.5) ? 6 : 19, 15, between(75, 100), exercises, note);
          if (type === 'legs') lastLegDay = day;
          if (chance(0.3)) progress({ bench: 1.25, squat: 1.25, deadlift: 2.5 });
        }
        if (dow === 1 && chance(0.4)) swim(day, between(1.5, 2), 128, 8);
        break;
      }
      case 'flu': {
        decay(0.01);
        if (iso10 === '2026-02-16') session(day, 19, 0, 40, [{ name: 'Barbell Bench Press', sets: work(lifts.bench * 0.85, 5, 3, 9) }, { name: 'Pull-Up', sets: reps(Math.max(3, lifts.pullupReps - 2), 2, 9) }], 'Still coughing but couldn\'t sit at home anymore.');
        break;
      }
      case 'running': {
        // Half-marathon plan. Weekly mileage: 12, 18, 30, 34, then it keeps going.
        const week = Math.floor((day - dayOf('2026-02-23')) / 7);
        if (week !== runWeek) { runWeek = week; runWeekKm = 0; }
        const target = [12, 18, 30, 34, 36, 38, 40][Math.min(week, 6)];
        const isRunDay = dow === 0 || dow === 2 || dow === 3 || dow === 5 || dow === 6;
        if (isRunDay && runWeekKm < target && chance(0.88)) {
          const long = dow === 6;
          const km = long ? Math.min(target * 0.4, 18) : Math.min(target / 4, target - runWeekKm);
          const pace = long ? 352 - week * 3 : chance(0.3) ? 300 - week * 2 : 335 - week * 3;
          if (km >= 3) {
            if (long && week >= 4) {
              // Long runs logged as sessions so there's room for a note.
              session(day, 8, 30, km * pace / 60, [{ name: 'Outdoor Run', sets: [{ metrics: { distance: round(km, 0.1), time: Math.round(km * pace), rpe: 8.5 } }] }], week === 5 ? 'Knee cranky after 12k, finished anyway.' : 'Long run. Left knee a bit sore on downhills.');
            } else run(day, km, pace, pace < 310 ? 8.5 : 7);
            runWeekKm += km;
          }
        }
        if (dow === 1 && chance(0.7)) swim(day, between(1.6, 2.2), 124, 7);
        if (dow === 4 && chance(0.7)) session(day, 18, 45, 45, runnerStrength(), chance(0.2) ? fresh(['Quick one, legs heavy from running.', 'Calves tight, did what I could.']) : undefined);
        if (dow === 1 && chance(0.25)) {
          // Occasionally he still squats heavy the day before an interval run.
          session(day, 19, 0, 50, [{ name: 'Barbell Back Squat', sets: [...warmups(lifts.squat, 2.5), ...work(lifts.squat, 5, 3, 8.5)] }, { name: 'Barbell Bench Press', sets: work(lifts.bench, 5, 3, 8) }]);
          lastLegDay = day;
        }
        decay(0.002);
        break;
      }
      case 'knee': {
        if (iso10 === '2026-04-14') session(day, 7, 0, 25, [{ name: 'Outdoor Run', sets: [{ metrics: { distance: 3.1, time: 1180, rpe: 9 } }] }], 'Knee pain from km 2, walked home. Sharp on the outside of the left knee.');
        if (dow === 2 && chance(0.5)) session(day, 18, 30, 40, [{ name: 'Barbell Bench Press', sets: work(lifts.bench * 0.95, 5, 3, 8) }, { name: 'Cable Lat Pulldown', sets: work(55, 10, 3, 8) }, { name: 'Stationary Bike', sets: [{ metrics: { duration: 900, distance: 6.2 } }] }], chance(0.5) ? fresh(['Upper only, knee still not right.', 'Bike felt fine for the knee.']) : undefined);
        if (dow === 1 && chance(0.6)) swim(day, between(1.4, 2), 128, 6);
        break;
      }
      case 'steady': {
        // The good block: Mon upper, Wed lower, Fri upper, alternate lower on Sat or hike.
        if (dow === 1 && chance(0.9)) swim(day, between(2.2, 2.8), 119, 7);
        if ((dow === 0 || dow === 4) && chance(0.9)) {
          // Each upper day ends with one strict set of bodyweight pull-ups to see where he is; it
          // takes him from 8 after the flu past 10 in May and June and levels off at 12.
          const pullUpTest: PlannedExercise = { name: 'Pull-Up', sets: [{ metrics: { reps: lifts.pullupReps, rpe: 9 }, restSeconds: 120 }] };
          session(day, 18, 20 + Math.floor(between(0, 20)), between(60, 72), [...upper(8), pullUpTest], chance(0.08) ? fresh(['Bench moving well.', 'Long day at work, kept it to the main lifts.']) : undefined);
          const morePullUps = chance(0.25);
          progress({ bench: 1.25, press: 0.5, row: 0.5, pullupReps: morePullUps && lifts.pullupReps < 12 ? 1 : 0 });
        }
        if (dow === 2 && chance(0.88)) {
          session(day, 18, 30, between(60, 70), lower(8, chance(0.4)));
          progress({ squat: 2.5, frontSquat: 1.25, deadlift: 2.5 });
          lastLegDay = day;
        }
        if (dow === 5 && chance(0.6)) hike(day, between(12, 18), between(4, 6), 6.5);
        if (dow === 6 && chance(0.35)) run(day, between(4, 6), 340, 6, 9);
        // A planned light week in mid-June.
        const last = sessions.at(-1);
        if (iso10 === '2026-06-15' && last && last.startedAt >= at(day, 0)) last.note = 'Deload week as planned. Everything at about 80%.';
        break;
      }
      case 'summer': {
        // Weekends away climbing (not in the app), a BJJ trial or two, lifting once or twice a week.
        if (dow === 2 && chance(0.6)) session(day, 19, 0, between(35, 50), climbSupport(), chance(0.35) ? fresh(['Bouldering Sunday, forearms still fried.', 'First BJJ trial class yesterday. Neck sore, loved it.', 'Climbed outdoors all weekend, fingers raw.', 'Another BJJ trial. Want to sign up properly in autumn.', 'Ring finger a bit sore after the weekend crimping.']) : undefined);
        if (dow === 4 && chance(0.4)) session(day, 18, 30, 55, upper(8));
        if (dow === 1 && chance(0.6)) swim(day, between(2.5, 3.4), 122, 7, 8);
        if (dow === 5 && chance(0.45)) hike(day, between(14, 22), between(5, 7.5), 7.5);
        decay(0.003);
        break;
      }
      case 'trip':
        decay(0.004);
        break;
      case 'push': {
        // Back with a vengeance. Five or six days, legs on Friday then a long hike Saturday,
        // an AM run + PM legs double day, a big deadlift jump that tweaks his back.
        if (dow === 1 && chance(0.8)) swim(day, between(2, 2.6), 121, 7.5);
        if (dow === 0 && chance(0.9)) session(day, 18, 15, 65, upper(8.5));
        if (dow === 2) {
          if (chance(0.5)) run(day, between(6, 8), 318, 8, 6);
          if (chance(0.85)) { session(day, 18, 45, 60, lower(8.5)); lastLegDay = day; }
        }
        if (dow === 3 && chance(0.6)) session(day, 18, 30, 50, climbSupport(), chance(0.4) ? fresh(['Signed up for BJJ, starting in October. Tuesday and Thursday nights.', 'Climbing gym after work, short session here after.']) : undefined);
        if (dow === 4 && chance(0.85)) {
          session(day, 18, 0, 60, [...lower(9), { name: 'Leg Press', sets: work(lifts.squat * 1.8, 12, 3, 9, { step: 5 }) }], fresh(['Legs before the weekend.', 'Heavy legs, hiking tomorrow.']));
          lastLegDay = day;
        }
        if (dow === 5 && chance(0.75)) hike(day, between(16, 24), between(6, 8), 8.5);
        if (dow === 6 && chance(0.4)) run(day, between(8, 12), 335, 7.5, 9);
        if (iso10 === '2026-09-16') {
          lifts.deadlift += 20;
          session(day, 19, 0, 55, [{ name: 'Barbell Deadlift', sets: [...warmups(lifts.deadlift, 5), ...work(lifts.deadlift, 3, 3, 10, { step: 5 })] }, { name: 'Weighted Pull-Up', sets: [{ metrics: { addedLoad: 10, reps: 4, rpe: 9.5 } }] }], 'Went for it on deadlift, +20kg. Lower back tight after the last set.');
        }
        if (iso10 === '2026-09-22') session(day, 17, 5, 252, [{ name: 'Barbell Bench Press', sets: [...warmups(lifts.bench, 2.5), ...work(lifts.bench, 5, 3, 8)] }], 'Forgot to end the session, was only an hour.');
        progress({ bench: 0.5, squat: 1.25 });
        break;
      }
      case 'slump': {
        if (iso10 === '2026-10-05') session(day, 21, 10, 35, [{ name: 'Barbell Bench Press', sets: work(lifts.bench * 0.9, 5, 3, 8.5) }, { name: 'Pull-Up', sets: reps(lifts.pullupReps - 1, 2, 8.5) }], 'Release week at work. Squeezed this in at 9pm.');
        if (iso10 === '2026-10-10') session(day, 11, 0, 15, [{ name: 'Barbell Back Squat', sets: work(lifts.squat * 0.8, 5, 1, 7) }], 'Felt flat, left after one set.');
        if (iso10 === '2026-10-06') swim(day, 1.2, 135, 6);
        break;
      }
      case 'bjj': {
        // BJJ on Tuesday and Thursday nights, not in the app. The masters swim is also on
        // Tuesday, so it stops without a word; some Saturdays he swims on his own instead.
        // Lifting: Monday upper (often late), Wednesday lower, both skipped about half the time.
        if (iso10 === '2026-10-19') decay(0.12); // back at about his slump numbers (bench 75 on 5 Oct)
        if (dow === 0 && chance(0.65)) {
          const late = chance(0.5);
          session(day, late ? 21 : 18, 15, between(45, 60), upper(8), chance(0.25) ? fresh(['Late one, work again.', 'Shoulders tight from rolling.']) : undefined);
          progress({ bench: 1.25, press: 0.5 });
        }
        if (dow === 2 && (iso10 === '2026-10-21' || chance(0.5))) {
          const note = iso10 === '2026-10-21' ? 'First real BJJ class last night. Got smashed, loved it.'
            : chance(0.3) ? fresh(['Ribs a bit sore on the left from rolling Tuesday.', 'Neck stiff from BJJ, squats felt fine.']) : undefined;
          session(day, 18, 45, between(45, 55), lower(8), note);
          progress({ squat: 2.5, deadlift: 2.5 });
          lastLegDay = day;
        }
        if (dow === 5 && chance(0.4)) swim(day, between(1.5, 2), 126, 6.5, 11);
        if (dow === 6 && chance(0.15)) hike(day, between(8, 12), between(3, 4), 6);
        break;
      }
    }
  }
  addFixedSessions();

  sessions.sort((a, b) => a.startedAt - b.startedAt);
  quickLogs.sort((a, b) => a.at - b.at);
  weights.sort((a, b) => a.at - b.at);
  void lastLegDay;
  return { sessions, quickLogs, weights };
}

/** The profile that goes with the year. */
export function athleteProfile(now: number) {
  const year = new Date(now).getUTCFullYear();
  return {
    displayName: 'John',
    onboarding: {
      practices: [
        { id: 'strength:General strength', label: 'General strength', world: 'strength' as const, level: 2 },
        { id: 'water:Swimming', label: 'Swimming', world: 'water' as const, level: 2 },
        { id: 'run:Road running', label: 'Road running', world: 'run' as const, level: 1 },
        { id: 'climb:Hiking', label: 'Hiking', world: 'climb' as const, level: 2 },
        { id: 'climb:Bouldering', label: 'Bouldering', world: 'climb' as const, level: 1 },
        { id: 'combat:BJJ', label: 'BJJ', world: 'combat' as const, level: 0 },
      ],
      values: ['improve' as const, 'adventure' as const, 'clear-head' as const],
      consent: true as const,
      sex: 'male' as const,
      birthYear: year - 35,
      heightCm: 181,
      weightKg: 81.4,
      shape: 'average' as const,
      bodyMapDone: true,
      discomfort: [{ regionId: 'left_knee', intensity: 2 }, { regionId: 'lower_back', intensity: 1 }],
      sleep: 1,
      sleepQuality: 2,
      dayLoad: 'sitting' as const,
      days: ['free', 'fixed', 'free', 'free', 'free', 'free', 'off'] as Array<'free' | 'fixed' | 'off'>,
      rhythm: 'plan' as const,
      blockWeeks: 2,
      push: 2,
      notes: 'Product manager, desk all day. Masters swim group on Tuesdays. I hike or climb most weekends when the weather is good. Want to run a half marathon next spring (tried this year, knee said no). Long term I want a BJJ black belt, just signed up at a gym. Bench 100 kg would be nice too.',
    },
  };
}

const goalDate = (isoDate: string) => Date.parse(`${isoDate}T12:00:00Z`);

/** His goals in the app: one met, two missed, two open. `exercise` is a catalogue name. */
export const ATHLETE_GOALS = [
  { title: 'Train 4 days a week', previewText: '4 training days every week', startsAt: goalDate('2026-09-01'), endsAt: goalDate('2026-12-20'), exercise: null, rule: { cadence: 'weekly' as const, metricKind: 'trainingDays' as const, threshold: 4, thresholdUnit: 'days' } },
  { title: 'Bench 100 kg', previewText: 'One set at 100 kg on bench', startsAt: goalDate('2026-05-04'), endsAt: goalDate('2026-12-31'), exercise: 'Barbell Bench Press', rule: { cadence: 'once' as const, metricKind: 'exerciseMaxLoadKg' as const, threshold: 100, thresholdUnit: 'kg' } },
  { title: 'Swim 40 km this summer', previewText: '40 km of swimming, June to August', startsAt: goalDate('2026-06-01'), endsAt: goalDate('2026-08-31'), exercise: 'Swim', rule: { cadence: 'total' as const, metricKind: 'cardioDistanceMeters' as const, threshold: 40_000, thresholdUnit: 'm' } },
  { title: 'Run a half marathon distance', previewText: 'One run of 21.1 km', startsAt: goalDate('2026-02-23'), endsAt: goalDate('2026-04-26'), exercise: 'Outdoor Run', rule: { cadence: 'once' as const, metricKind: 'cardioDistanceMeters' as const, threshold: 21_100, thresholdUnit: 'm' } },
  { title: '10 strict pull-ups', previewText: '10 pull-ups in one set', startsAt: goalDate('2025-10-20'), endsAt: goalDate('2026-06-30'), exercise: 'Pull-Up', rule: { cadence: 'once' as const, metricKind: 'exerciseTotalReps' as const, threshold: 10, thresholdUnit: 'reps' } },
];
