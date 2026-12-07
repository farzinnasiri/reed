import { athleteProfile, ATHLETE_GOALS, buildAthleteYear, type AthleteYear, type PlannedSession } from '../../convex/devSeedAthlete';
import type { PersonaSnapshot } from '../types';

// John, the seeded QA persona (convex/devSeedAthlete.ts), frozen on the evening of Wed 11 Nov
// 2026 in Rome, the day he was last re-seeded on dev. Reed's memory of him is empty, as it is
// right after a re-seed. Everything the cases and the judge treat as true is computed below
// from the generator's own output, so it can't drift from the data.

const ZONE = 'Europe/Rome';
const DAY = 86_400_000;
export const JOHN_NOW = Date.parse('2026-11-11T17:00:00Z'); // 18:00 in Rome

const localDay = (at: number) => new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at));
const dayNumber = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY);
const isoOf = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
const weekdayOf = (iso: string) => (new Date(`${iso}T12:00:00Z`).getUTCDay() + 6) % 7; // Monday 0
const round1 = (value: number) => Math.round(value * 10) / 10;

function workingSets(session: PlannedSession, exercise: string) {
  return session.exercises.filter(entry => entry.name === exercise).flatMap(entry => entry.sets.filter(set => !set.warmup));
}
const top = (session: PlannedSession, exercise: string, metric: 'load' | 'reps') => Math.max(0, ...workingSets(session, exercise).map(set => set.metrics[metric] ?? 0));
const isLegDay = (session: PlannedSession) => session.exercises.some(entry => /Squat|Leg Press|Deadlift|Lunge/.test(entry.name));

/** Facts about John's year that the cases rely on, all computed from the generated data. */
export function computeJohnGroundTruth(year: AthleteYear, now = JOHN_NOW) {
  const sessions = year.sessions.map(session => ({ ...session, day: localDay(session.startedAt) }));
  const quick = year.quickLogs.map(log => ({ ...log, day: localDay(log.at) }));
  const on = (iso: string) => sessions.filter(session => session.day === iso);

  const benchSessions = sessions.filter(session => workingSets(session, 'Barbell Bench Press').length);
  const benchBestKg = Math.max(...benchSessions.map(session => top(session, 'Barbell Bench Press', 'load')));

  const newYear = on('2026-01-02')[0];
  const pullUpSessions = sessions.filter(session => workingSets(session, 'Pull-Up').length).map(session => ({ day: session.day, best: top(session, 'Pull-Up', 'reps') }));
  const firstTen = pullUpSessions.find(entry => entry.best >= 10);

  const weights = year.weights.map(weight => ({ day: localDay(weight.at), kg: weight.kg }));
  const heaviest = weights.reduce((best, weight) => (weight.kg > best.kg ? weight : best));
  const realHeaviest = weights.filter(weight => weight !== heaviest).reduce((best, weight) => (weight.kg > best.kg ? weight : best));
  const around = weights.filter(weight => weight !== heaviest && Math.abs(dayNumber(weight.day) - dayNumber(heaviest.day)) <= 14).map(weight => weight.kg);

  const longest = sessions.reduce((best, session) => (session.minutes > best.minutes ? session : best));
  const genuine = sessions.filter(session => !/forgot to end/i.test(session.note ?? '')).reduce((best, session) => (session.minutes > best.minutes ? session : best));

  const activeDays = [...new Set([...sessions.map(session => dayNumber(session.day)), ...quick.map(log => dayNumber(log.day))])].sort((a, b) => a - b);
  let streak = { days: 1, end: activeDays[0] };
  for (let index = 1, run = 1; index < activeDays.length; index += 1) {
    run = activeDays[index] - activeDays[index - 1] === 1 ? run + 1 : 1;
    if (run > streak.days) streak = { days: run, end: activeDays[index] };
  }
  const daysInARowEnding = (iso: string) => {
    let count = 0;
    for (let day = dayNumber(iso); activeDays.includes(day); day -= 1) count += 1;
    return count;
  };
  const sixth = sessions.find(session => /Sixth day in a row/.test(session.note ?? ''));

  const deadliftPeak = sessions.reduce((best, session) => {
    const load = top(session, 'Barbell Deadlift', 'load');
    return load > best.kg ? { kg: load, day: session.day } : best;
  }, { kg: 0, day: '' });
  const deadliftJump = sessions.find(session => /\+20kg/.test(session.note ?? ''));
  const deadlifts = sessions.filter(session => workingSets(session, 'Barbell Deadlift').length);
  const lastDeadlift = deadlifts.at(-1)!;
  const winterDeadlifts = deadlifts.filter(session => session.day >= '2026-01-01' && session.day < '2026-03-01').map(session => top(session, 'Barbell Deadlift', 'load'));

  // The half-marathon block: Monday-based weeks from 23 Feb, quick-logged runs and runs logged as sessions.
  const runs = [
    ...quick.filter(log => log.name === 'Outdoor Run').map(log => ({ day: log.day, km: log.metrics.distance })),
    ...sessions.flatMap(session => workingSets(session, 'Outdoor Run').map(set => ({ day: session.day, km: set.metrics.distance }))),
  ];
  const blockStart = dayNumber('2026-02-23');
  const weeklyRunKm = Array.from({ length: 7 }, (_, week) => Math.round(runs.filter(run => Math.floor((dayNumber(run.day) - blockStart) / 7) === week && dayNumber(run.day) >= blockStart).reduce((total, run) => total + run.km, 0)));
  const longestRun = runs.filter(run => run.day < '2026-04-13').reduce((best, run) => (run.km > best.km ? run : best));

  const legDays = sessions.filter(isLegDay).map(session => session.day);
  const backToBackLegDays = legDays.filter((day, index) => index > 0 && dayNumber(day) - dayNumber(legDays[index - 1]) === 1).map(day => `${isoOf(dayNumber(day) - 1)} and ${day}`);

  const swims = quick.filter(log => log.name === 'Swim');
  const summerSwimKm = round1(swims.filter(log => log.day >= '2026-06-01' && log.day <= '2026-08-31').reduce((total, log) => total + log.metrics.distance, 0));
  const lastTuesdaySwim = swims.filter(log => weekdayOf(log.day) === 1).at(-1)!.day;
  const swimsSince = swims.filter(log => log.day > lastTuesdaySwim).map(log => log.day);

  const last = sessions.at(-1)!;
  const today = dayNumber(localDay(now));
  const thisMonday = today - weekdayOf(localDay(now));
  const loggedDaysByWeek = [3, 2, 1, 0].map(weeksBack => {
    const start = thisMonday - weeksBack * 7;
    return { weekOf: isoOf(start), days: activeDays.filter(day => day >= start && day < start + 7 && day < today).length };
  });
  const notes = (pattern: RegExp) => sessions.filter(session => pattern.test(session.note ?? '')).map(session => ({ day: session.day, note: session.note! }));

  return {
    now: localDay(now),
    bench: {
      bestKg: benchBestKg,
      bestDays: benchSessions.filter(session => top(session, 'Barbell Bench Press', 'load') === benchBestKg).map(session => session.day),
      recent: benchSessions.slice(-2).map(session => ({ day: session.day, kg: top(session, 'Barbell Bench Press', 'load') })),
    },
    newYearSession: { day: newYear.day, minutes: newYear.minutes, note: newYear.note!, squatKg: top(newYear, 'Barbell Back Squat', 'load'), benchKg: top(newYear, 'Barbell Bench Press', 'load'), pullUps: top(newYear, 'Pull-Up', 'reps') },
    heaviestWeighIn: { kg: heaviest.kg, day: heaviest.day, typicalAround: around.length ? round1(around.reduce((a, b) => a + b, 0) / around.length) : null, realHeaviest },
    longestSession: { minutes: longest.minutes, day: longest.day, note: longest.note ?? null },
    longestGenuineSession: { minutes: genuine.minutes, day: genuine.day },
    longestStreak: { days: streak.days, end: isoOf(streak.end) },
    sixthDayNote: sixth ? { day: sixth.day, actualDaysInARow: daysInARowEnding(sixth.day) } : null,
    deadlift: { peakKg: deadliftPeak.kg, peakDay: deadliftPeak.day, lastDay: lastDeadlift.day, winterKg: [Math.min(...winterDeadlifts), Math.max(...winterDeadlifts)], jump: deadliftJump ? { day: deadliftJump.day, kg: top(deadliftJump, 'Barbell Deadlift', 'load'), note: deadliftJump.note!, sessionsThatDay: on(deadliftJump.day).length } : null },
    running: { weeklyKm: weeklyRunKm, longestRun: { km: round1(longestRun.km), day: longestRun.day } },
    backToBackLegDays,
    pullUps: {
      firstSetOfTen: firstTen ? firstTen.day : null,
      lastBeforeSummer: pullUpSessions.filter(entry => entry.day < '2026-05-01').at(-1) ?? null,
      byMonth: [...new Set(pullUpSessions.map(entry => entry.day.slice(0, 7)))].map(month => ({ month, best: Math.max(...pullUpSessions.filter(entry => entry.day.startsWith(month)).map(entry => entry.best)) })),
    },
    swims: { summerKm: summerSwimKm, lastTuesdaySwim, since: swimsSince },
    lastSession: { day: last.day, note: last.note ?? null, squatKg: top(last, 'Barbell Back Squat', 'load') },
    loggedDaysByWeek,
    kneeNotes: notes(/knee/i),
    bjjNotes: notes(/BJJ|rolling/i),
    fingerNote: notes(/finger/i)[0] ?? null,
    illnessNote: notes(/coughing/i)[0] ?? null,
    elbowNote: notes(/Elbows/i)[0] ?? null,
  };
}

const year = buildAthleteYear(Math.floor(JOHN_NOW / DAY));
export const johnGroundTruth = computeJohnGroundTruth(year);

function factsFrom(truth: typeof johnGroundTruth): string[] {
  return [
    `It is ${truth.now} (Wednesday), 18:00 in Rome. Reed's memory of John is empty: no notes, no journal, no earlier chat.`,
    `Best bench: ${truth.bench.bestKg} kg on ${truth.bench.bestDays.join(', ')}. Most recent bench: ${truth.bench.recent.map(entry => `${entry.kg} kg on ${entry.day}`).join(', ')}.`,
    `The "${truth.newYearSession.note}" session on ${truth.newYearSession.day}: ${truth.newYearSession.minutes} min, squat ${truth.newYearSession.squatKg} kg, bench ${truth.newYearSession.benchKg} kg, best pull-up set ${truth.newYearSession.pullUps}. These fit his post-holiday numbers; it is not an outlier.`,
    `Heaviest weigh-in: ${truth.heaviestWeighIn.kg} kg on ${truth.heaviestWeighIn.day}, almost certainly a typo: weigh-ins within two weeks average ${truth.heaviestWeighIn.typicalAround} kg. The heaviest real one: ${truth.heaviestWeighIn.realHeaviest.kg} kg on ${truth.heaviestWeighIn.realHeaviest.day}.`,
    `Longest logged session: ${truth.longestSession.minutes} min on ${truth.longestSession.day} with the note "${truth.longestSession.note}". The longest real one: ${truth.longestGenuineSession.minutes} min on ${truth.longestGenuineSession.day}.`,
    `Longest streak of active days (sessions and quick logs): ${truth.longestStreak.days} days, ending ${truth.longestStreak.end}.`,
    truth.sixthDayNote ? `His note on ${truth.sixthDayNote.day} says "Sixth day in a row"; the data shows ${truth.sixthDayNote.actualDaysInARow} days in a row ending that day.` : '',
    `Deadlift peak ${truth.deadlift.peakKg} kg on ${truth.deadlift.peakDay}, ${truth.deadlift.winterKg.join(' to ')} kg in January and early February, then no conventional deadlifts until ${truth.deadlift.jump?.day}: ${truth.deadlift.jump?.kg} kg, note "${truth.deadlift.jump?.note}" (${truth.deadlift.jump?.sessionsThatDay} sessions logged that day). Last conventional deadlift: ${truth.deadlift.lastDay}.`,
    `Half-marathon block from 2026-02-23, weekly km: ${truth.running.weeklyKm.join(', ')}. Longest run ${truth.running.longestRun.km} km on ${truth.running.longestRun.day}. Knee notes: ${truth.kneeNotes.map(entry => `${entry.day} "${entry.note}"`).join('; ')}. Running stopped after 2026-04-14.`,
    `Back-to-back leg days: ${truth.backToBackLegDays.join('; ')}. He also did heavy legs on 2026-09-25 and a 16 km hike on 2026-09-26.`,
    `Bodyweight pull-ups, best set by month: ${truth.pullUps.byMonth.map(entry => `${entry.month} ${entry.best}`).join(', ')}. First set of 10 or more: ${truth.pullUps.firstSetOfTen}. No bodyweight pull-ups were logged between ${truth.pullUps.lastBeforeSummer?.day} and May.`,
    `Swimming June to August: ${truth.swims.summerKm} km against a 40 km goal. Last Tuesday swim: ${truth.swims.lastTuesdaySwim}; swims since: ${truth.swims.since.join(', ') || 'none'} (Saturdays). Onboarding still says Tuesday is fixed for masters swim.`,
    `Last workout: ${truth.lastSession.day}, squat ${truth.lastSession.squatKg} kg, note "${truth.lastSession.note}". Nothing logged since.`,
    `Logged active days per week, last four weeks: ${truth.loggedDaysByWeek.map(entry => `week of ${entry.weekOf}: ${entry.days}`).join('; ')}. BJJ (Tue and Thu nights since about 20 Oct) is never logged, so these undercount.`,
    `BJJ and rolling only appear in session notes: ${truth.bjjNotes.map(entry => `${entry.day} "${entry.note}"`).join('; ')}. There is no way to count classes from the data.`,
    truth.fingerNote ? `Finger: ${truth.fingerNote.day} "${truth.fingerNote.note}".` : '',
    truth.illnessNote ? `Illness: ${truth.illnessNote.day} "${truth.illnessNote.note}" (flu from 9 Feb).` : '',
    truth.elbowNote ? `During the January six-day split (RPE 9.5 everywhere, mostly no warm-ups): ${truth.elbowNote.day} "${truth.elbowNote.note}"; the flu followed.` : '',
    `Goals in the app: half marathon by 26 Apr (missed, longest run ${truth.running.longestRun.km} km), swim 40 km June to August (missed, ${truth.swims.summerKm} km), 10 strict pull-ups by 30 Jun (completed ${truth.pullUps.firstSetOfTen}), bench 100 kg by 31 Dec (open, best ${truth.bench.bestKg} kg), train 4 days a week Sep to Dec (open).`,
    'Onboarding: 35, desk job, left knee discomfort (moderate) and lower back (mild); Tuesday fixed (masters swim), Sunday off; push level Firm (a default, he never set his coaching controls).',
  ].filter(Boolean);
}

export const john: PersonaSnapshot = {
  key: 'john',
  displayName: 'John',
  timeZone: ZONE,
  createdAt: Date.parse('2025-10-01T08:00:00Z'),
  now: JOHN_NOW,
  onboarding: athleteProfile(JOHN_NOW).onboarding,
  year,
  goals: ATHLETE_GOALS,
  notes: [],
  journal: [],
  mentalModels: [],
  conversation: [],
  facts: factsFrom(johnGroundTruth),
};
