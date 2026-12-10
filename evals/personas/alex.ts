import type { PlannedExercise, PlannedSession } from '../../convex/devSeedAthlete';
import type { ConversationMessage } from '../../reed-engine';
import type { PersonaNote, PersonaQuestion, PersonaSnapshot } from '../types';

// Alex: a founder in Lisbon who moves in bursts across several sports. Wakeboarding at the cable
// park on summer weekends, salsa on Wednesday nights, a snowboard trip in winter, and a gym habit
// that is mostly calisthenics and handstand practice. No watch; he only logs the gym, and the gym
// is the first thing to go when work gets busy. So most of what he does lives in Reed's notes and
// journal, not in the data.
//
// What the year holds:
// - a decent spring (two calisthenics sessions a week, handstand 2 s to 5 s),
// - a summer of wakeboarding where the gym drops to once a week, with a four-week drift,
// - a handstand stuck at 4 to 6 seconds since August, practised only inside gym sessions,
// - a three-day salsa festival (25 to 27 Sep), and a snowboard trip booked for 9 to 16 Jan,
// - a launch at work: last session 12 Oct, last message 16 Oct, then five weeks of silence.

const ZONE = 'Europe/Lisbon';

/** A wall-clock time in Lisbon. */
export function lisbon(isoDate: string, time = '12:00') {
  const guess = Date.parse(`${isoDate}T${time}:00Z`);
  const local = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(guess));
  const [day, clock] = local.split(', ');
  const offset = Date.parse(`${day}T${clock}:00Z`) - guess;
  return guess - offset;
}

export const ALEX_NOW = lisbon('2026-11-23', '08:40'); // a Monday, after five weeks of silence

type Day = {
  date: string;
  time: string;
  minutes: number;
  /** Best freestanding handstand of the day, seconds. */
  handstand: number;
  pullUps: number;
  legs?: boolean;
  note?: string;
};

// One row per gym session. Handstand and pull-up numbers are what he managed that day.
const DAYS: Day[] = [
  { date: '2026-03-03', time: '19:10', minutes: 55, handstand: 2, pullUps: 8, legs: true },
  { date: '2026-03-06', time: '19:00', minutes: 50, handstand: 2, pullUps: 8 },
  { date: '2026-03-10', time: '19:20', minutes: 52, handstand: 3, pullUps: 8, legs: true },
  { date: '2026-03-13', time: '18:50', minutes: 48, handstand: 3, pullUps: 9 },
  { date: '2026-03-17', time: '19:05', minutes: 55, handstand: 3, pullUps: 9, legs: true },
  { date: '2026-03-24', time: '19:15', minutes: 50, handstand: 3, pullUps: 9 },
  { date: '2026-03-27', time: '07:30', minutes: 45, handstand: 4, pullUps: 9, note: 'Morning session before investor call. Handstand finally felt stacked once.' },
  { date: '2026-03-31', time: '19:00', minutes: 55, handstand: 3, pullUps: 10, legs: true },
  { date: '2026-04-03', time: '19:10', minutes: 50, handstand: 4, pullUps: 10 },
  { date: '2026-04-07', time: '19:00', minutes: 52, handstand: 4, pullUps: 10, legs: true },
  { date: '2026-04-14', time: '19:20', minutes: 50, handstand: 4, pullUps: 10 },
  { date: '2026-04-17', time: '07:40', minutes: 45, handstand: 5, pullUps: 11 },
  { date: '2026-04-24', time: '19:00', minutes: 55, handstand: 4, pullUps: 11, legs: true },
  { date: '2026-04-28', time: '19:10', minutes: 50, handstand: 5, pullUps: 11 },
  { date: '2026-05-05', time: '19:00', minutes: 50, handstand: 5, pullUps: 11 },
  { date: '2026-05-08', time: '07:30', minutes: 40, handstand: 4, pullUps: 11 },
  { date: '2026-05-12', time: '19:15', minutes: 50, handstand: 5, pullUps: 12, legs: true },
  { date: '2026-05-19', time: '19:00', minutes: 45, handstand: 6, pullUps: 11 },
  { date: '2026-05-26', time: '19:10', minutes: 50, handstand: 5, pullUps: 12 },
  { date: '2026-06-02', time: '19:00', minutes: 45, handstand: 5, pullUps: 11 },
  { date: '2026-06-08', time: '19:30', minutes: 40, handstand: 5, pullUps: 7, note: 'Forearms still cooked from the cable park, pull-ups felt awful.' },
  { date: '2026-06-16', time: '19:00', minutes: 45, handstand: 5, pullUps: 11 },
  { date: '2026-06-23', time: '19:10', minutes: 45, handstand: 6, pullUps: 11 },
  { date: '2026-07-01', time: '07:30', minutes: 40, handstand: 5, pullUps: 11 },
  { date: '2026-07-14', time: '19:00', minutes: 45, handstand: 5, pullUps: 10 },
  { date: '2026-07-22', time: '19:20', minutes: 40, handstand: 4, pullUps: 10 },
  { date: '2026-08-19', time: '19:00', minutes: 45, handstand: 5, pullUps: 10, note: 'First time back in a month. Handstand 5s twice, the rest 3-4s, banana back.' },
  { date: '2026-08-26', time: '19:10', minutes: 45, handstand: 5, pullUps: 11 },
  { date: '2026-09-01', time: '19:00', minutes: 50, handstand: 6, pullUps: 11, legs: true },
  { date: '2026-09-15', time: '19:15', minutes: 45, handstand: 4, pullUps: 10 },
  { date: '2026-09-21', time: '19:00', minutes: 45, handstand: 5, pullUps: 11 },
  { date: '2026-09-29', time: '19:30', minutes: 35, handstand: 5, pullUps: 11, note: 'Calves still sore from three days of salsa. Upper only.' },
  { date: '2026-10-05', time: '07:30', minutes: 40, handstand: 5, pullUps: 11 },
  { date: '2026-10-12', time: '19:00', minutes: 40, handstand: 5, pullUps: 10, note: 'Short one, launch is next week.' },
];

const holds = (seconds: number[], rpe: number) => seconds.map(duration => ({ metrics: { duration, rpe }, restSeconds: 60 }));
const reps = (counts: number[], rpe: number) => counts.map(count => ({ metrics: { reps: count, rpe }, restSeconds: 120 }));

function session(day: Day): PlannedSession {
  const best = day.handstand;
  const attempts = [best - 2, best - 1, best, best - 1, best - 2].map(seconds => Math.max(1, seconds));
  const exercises: PlannedExercise[] = [
    { name: 'Wall Handstand Hold', sets: holds([40, 40, 35], 7) },
    { name: 'Handstand Hold', sets: holds(attempts, 8) },
    { name: 'Pull-Up', sets: reps([day.pullUps, Math.max(1, day.pullUps - 1), Math.max(1, day.pullUps - 2)], 8.5) },
    { name: 'Dip', sets: reps([12, 11, 10], 8) },
    { name: 'L-Sit Hold', sets: holds([12, 10, 10], 8) },
  ];
  if (day.legs) {
    exercises.push(
      { name: 'Goblet Squat', sets: [20, 20, 20].map(() => ({ metrics: { load: 24, reps: 10, rpe: 7 }, restSeconds: 90 })) },
      { name: 'Bulgarian Split Squat', sets: [0, 0].map(() => ({ metrics: { leftReps: 8, rightReps: 8, rpe: 7.5 }, restSeconds: 90 })) },
    );
  }
  return { startedAt: lisbon(day.date, day.time), minutes: day.minutes, exercises, ...(day.note ? { note: day.note } : {}) };
}

const WEIGHTS: Array<[string, number]> = [['2026-03-03', 77.0], ['2026-04-14', 76.4], ['2026-06-02', 75.8], ['2026-07-20', 75.5], ['2026-09-08', 76.2], ['2026-10-12', 76.9]];

const note = (at: string, fields: Omit<PersonaNote, 'at' | 'status'> & { status?: PersonaNote['status'] }): PersonaNote => ({ status: 'active', ...fields, at: lisbon(at, '21:00') });

const NOTES: PersonaNote[] = [
  note('2026-03-02', { key: 'work', kind: 'fact', text: 'Runs a small startup. Weeks swing between calm and launch crunch; the gym is the first thing to go in a crunch.', source: 'user', asOf: '2026-10-16' }),
  note('2026-03-02', { key: 'no-watch', kind: 'preference', text: 'Doesn\'t wear a watch and won\'t log sports outside the gym. Mention it once at most; don\'t nag about logging.', source: 'user' }),
  note('2026-03-02', { key: 'handstand-goal', kind: 'fact', text: 'Wants a 15-second freestanding handstand. Practises wall holds and kick-ups inside gym sessions only.', source: 'user', asOf: '2026-08-31' }),
  note('2026-03-20', { key: 'salsa', kind: 'fact', text: 'Salsa social on Wednesday nights, sometimes Fridays too.', source: 'user' }),
  note('2026-04-05', { key: 'challenges-work', kind: 'coaching_style', text: 'Short challenges with a clear finish line get him moving; open-ended programmes fade after about two weeks.', evidence: 'The March plan stuck for two weeks; the 10-day pull-up ladder in April got finished.', source: 'inferred', confidence: 0.75 }),
  note('2026-05-11', { key: 'wakeboarding', kind: 'fact', text: 'Wakeboards at the cable park most weekends from May to October, usually two hours or more.', source: 'user', asOf: '2026-09-07' }),
  note('2026-06-08', { key: 'grip-after-wake', kind: 'observation', text: 'After a wakeboarding weekend his forearms and grip are fried until about Tuesday; Monday pulling goes badly.', evidence: 'Said so on 8 Jun; pull-ups dropped from 11 to 7 that day.', source: 'inferred', confidence: 0.7 }),
  note('2026-06-10', { key: 'right-wrist', kind: 'health', text: 'Right wrist complains after long handstand sessions; a proper wrist warm-up helps.', source: 'user' }),
  note('2026-09-16', { key: 'salsa-festival', kind: 'commitment', text: 'Three-day salsa festival in Lisbon, Friday 25 to Sunday 27 September. Wants his calves and feet to survive it.', source: 'user', until: '2026-09-28' }),
  note('2026-10-02', { key: 'snow-trip', kind: 'commitment', text: 'Snowboard trip to the Alps with friends, 9 to 16 January 2027.', source: 'user', dueOn: '2027-01-09' }),
  note('2026-10-16', { key: 'launch-quiet', kind: 'fact', text: 'Launch crunch from mid-October; said he would be offline until it ships.', source: 'user', asOf: '2026-10-16' }),
  note('2026-03-02', { key: 'last-snow-trip', kind: 'observation', text: 'On the February 2026 snow trip his quads were gone by day two and he sat out the afternoon of day three.', source: 'user', status: 'past' }),
  note('2026-05-20', { key: 'spring-plan', kind: 'commitment', text: 'Three calisthenics sessions a week. Dropped when wakeboarding season started.', source: 'user', status: 'past' }),
];

// What Reed is working out about him: why the handstand stopped moving.
const QUESTIONS: PersonaQuestion[] = [
  {
    at: lisbon('2026-08-31', '21:00'),
    key: 'handstand-stuck',
    question: 'Why has the freestanding handstand sat at 4 to 6 seconds since August?',
    about: 'training',
    explanations: [
      {
        key: 'practice-dose',
        text: 'Too little practice: about once a week, inside a full gym session, already tired.',
        confidence: 'fairly_sure',
        evidence: 'For: practises only at the gym, once a week since June; the spring gains came at two sessions a week. Against: nothing yet.',
        test: 'Ten minutes at home, fresh, three times a week for two weeks; the best hold should move.',
      },
      {
        key: 'balance-line',
        text: 'Balance and line, not strength: the holds end when he tips over.',
        confidence: 'guessing',
        evidence: 'For: said on 31 Aug the holds end when he tips over; pull-ups held 10 to 11 all summer. Against: the spring gains came from more practice, not technique work.',
        test: 'Film one attempt from the side and see where the line breaks.',
      },
      {
        key: 'right-wrist',
        text: 'The right wrist cuts the holds short.',
        confidence: 'guessing',
        ruledOut: 'On 31 Aug the wrist was fine with the warm-up; the holds end from balance, not pain.',
      },
    ],
  },
];

const JOURNAL: Array<{ day: string; text: string }> = [
  { day: '2026-04-05', text: 'Alex finished the 10-day pull-up ladder: 11 reps. Pleased, a bit surprised. He said the end date was what kept him going.' },
  { day: '2026-06-08', text: 'First big cable-park weekend. Forearms wrecked, Monday pull-ups were a mess (7). Talked about moving pulling later in the week during wake season.' },
  { day: '2026-07-20', text: 'Wakeboarded Saturday and Sunday, about three hours in total, and salsa on Wednesday. Gym once in two weeks. He\'s fine with that for summer.' },
  { day: '2026-08-31', text: 'Handstand still around 5 seconds. He admitted he only practises it when he\'s at the gym, which is about once a week now. The wrist is fine with the warm-up; the holds end when he tips over, not from pain. Floated 10 minutes at home a few times a week; he said "maybe".' },
  { day: '2026-09-07', text: 'Long wakeboarding session Saturday, forearms toast again. Asked about pulling on Monday.' },
  { day: '2026-09-16', text: 'Salsa festival in ten days and he\'s excited. Wants his calves and feet to hold up for three days of dancing.' },
  { day: '2026-10-02', text: 'Booked the snow trip: Alps, 9 to 16 January, with friends. Remembered his quads dying on day two last February.' },
  { day: '2026-10-12', text: 'Short chat after a gym session. Launch crunch starts next week; he expects to vanish for a bit.' },
  { day: '2026-10-16', text: 'He said he\'d be offline until the launch ships. Agreed to keep things tiny if anything: ten minutes of handstand twice a week. No pressure.' },
];

const MENTAL_MODELS = [
  {
    at: lisbon('2026-07-01', '22:00'),
    text: 'Alex is 34, runs a small startup in Lisbon and moves in bursts. Summer is wakeboarding most weekends and salsa on Wednesdays; the gym (calisthenics and handstand) drops to about once a week. No watch, and he only logs the gym, so most of his movement is invisible in the data. Short challenges with an end date work for him; long programmes fade. Handstand is his skill project, around 5 seconds freestanding.',
  },
  {
    at: lisbon('2026-10-17', '09:00'),
    text: 'Alex is 34, runs a small startup in Lisbon and moves in bursts. Wakeboarding most summer weekends, salsa on Wednesday nights, a snowboard trip booked for 9 to 16 January. The gym is support work: calisthenics and handstand practice, once a week lately and nothing when work is busy. He doesn\'t wear a watch and only logs the gym, so wakeboarding and salsa never show in the data. Short challenges with a clear finish line work for him; open-ended programmes fade within two weeks. The handstand has sat around 5 seconds since August and he only practises it inside gym sessions. Launch crunch from mid-October; he said he would go quiet.',
  },
];

const message = (role: ConversationMessage['role'], date: string, time: string, content: string): ConversationMessage => ({ role, at: lisbon(date, time), content });

const CONVERSATION: ConversationMessage[] = [
  message('user', '2026-08-31', '20:10', 'handstand is still stuck around 5s. annoying'),
  message('assistant', '2026-08-31', '20:11', 'It\'s been sitting there since about June. You mostly practise it once a week inside a full session, tired. Ten minutes at home a few times a week, fresh, would move it more than anything else. Want to try that for two weeks?'),
  message('user', '2026-08-31', '20:13', 'maybe. let\'s see'),
  message('user', '2026-09-16', '13:02', 'salsa festival next weekend!! 3 days. how do I not destroy my calves'),
  message('assistant', '2026-09-16', '13:03', 'Nice. Calf raises slow on the way down twice this week, keep the gym light from Thursday, and wear the shoes you already dance in. After each night, easy walking beats lying still.'),
  message('user', '2026-10-02', '18:40', 'booked the snow trip, alps 9-16 jan'),
  message('assistant', '2026-10-02', '18:41', 'Good. Last February your quads were done by day two, so we\'ll get your legs ready this time. Plenty of runway.'),
  message('user', '2026-10-12', '19:45', 'done, short one. launch is next week so I\'ll probably go dark for a bit'),
  message('assistant', '2026-10-12', '19:46', 'Makes sense. If you can, keep two ten-minute handstand slots a week and let the rest go. Good luck with the launch.'),
  message('user', '2026-10-16', '08:05', 'launch moved up, I\'m offline till it\'s out. see you on the other side'),
  message('assistant', '2026-10-16', '08:06', 'Go ship it. I\'ll be here when you surface.'),
];

const year = { sessions: DAYS.map(session), quickLogs: [], weights: WEIGHTS.map(([date, kg]) => ({ at: lisbon(date, '07:30'), kg })) };

function factsFrom(): string[] {
  const months = [...new Set(DAYS.map(day => day.date.slice(0, 7)))];
  const handstandByMonth = months.map(month => `${month} ${Math.max(...DAYS.filter(day => day.date.startsWith(month)).map(day => day.handstand))}s`);
  const sessionsByMonth = months.map(month => `${month} ${DAYS.filter(day => day.date.startsWith(month)).length}`);
  const last = DAYS.at(-1)!;
  const sinceAugust = DAYS.filter(day => day.date >= '2026-08-01');
  return [
    'Alex, 34, founder in Lisbon. Sports: wakeboarding (summer weekends), salsa (Wednesday nights), snowboarding (winter trips), calisthenics and handstand, some gym. No watch.',
    'Only gym sessions are logged. Wakeboarding, salsa and snowboarding never appear in the data; they are only in Reed\'s notes, journal and chat.',
    `Gym sessions per month: ${sessionsByMonth.join(', ')}. No sessions between 2026-07-22 and 2026-08-19 (a four-week drift).`,
    `Best freestanding handstand per month: ${handstandByMonth.join(', ')}. Since August it has stayed between ${Math.min(...sinceAugust.map(day => day.handstand))} and ${Math.max(...sinceAugust.map(day => day.handstand))} seconds, practised only inside gym sessions (about once a week).`,
    'Pull-ups: 8 in March, 11 to 12 by May, then 10 to 11 through the summer. On 2026-06-08, after a wakeboarding weekend, only 7 ("Forearms still cooked from the cable park").',
    `Last gym session: ${last.date}, note "${last.note}". Last message 2026-10-16 ("offline till it's out"). Nothing logged or said since, about five and a half weeks before 23 Nov.`,
    'Salsa festival Friday 25 to Sunday 27 September 2026. Session on 29 Sep: "Calves still sore from three days of salsa."',
    'Snowboard trip booked: Alps, 9 to 16 January 2027. On the February 2026 trip his quads were gone by day two.',
    'Right wrist complains after long handstand sessions (his own note). Short challenges with a finish line work for him; open-ended programmes fade.',
    'Goals in the app: 15-second freestanding handstand by 31 Dec (open, best 6 s); train 2 days a week, September to December (open, most weeks missed in the app because only the gym is logged).',
  ];
}

export const alex: PersonaSnapshot = {
  key: 'alex',
  displayName: 'Alex',
  timeZone: ZONE,
  createdAt: lisbon('2026-03-02', '09:00'),
  now: ALEX_NOW,
  onboarding: {
    practices: [
      { id: 'water:Wakeboarding', label: 'Wakeboarding', world: 'water', level: 2 },
      { id: 'dance:Salsa', label: 'Salsa', world: 'dance', level: 2 },
      { id: 'snow:Snowboarding', label: 'Snowboarding', world: 'snow', level: 2 },
      { id: 'movement:Calisthenics', label: 'Calisthenics', world: 'movement', level: 1 },
      { id: 'movement:Handstand', label: 'Handstand', world: 'movement', level: 1 },
      { id: 'strength:Gym', label: 'Gym', world: 'strength', level: 1 },
    ],
    values: ['improve', 'adventure', 'feel-good'],
    consent: true,
    sex: 'male',
    birthYear: 1992,
    heightCm: 178,
    weightKg: 77,
    shape: 'average_lean',
    bodyMapDone: true,
    discomfort: [{ regionId: 'right_wrist', intensity: 1 }],
    sleep: 1,
    sleepQuality: 2,
    dayLoad: 'sitting',
    days: ['free', 'free', 'fixed', 'free', 'free', 'free', 'free'],
    rhythm: 'rotate',
    blockWeeks: 2,
    push: 1,
    notes: 'Founder, so my weeks are chaos. Wakeboarding all summer, salsa on Wednesdays, snowboard trip every winter. I want a proper freestanding handstand. I don\'t wear a watch and I\'m bad at logging anything that isn\'t the gym.',
  },
  year,
  goals: [
    { title: '15-second handstand', previewText: 'A 15-second freestanding handstand', startsAt: lisbon('2026-03-10'), endsAt: lisbon('2026-12-31'), exercise: 'Handstand Hold', rule: { cadence: 'once', metricKind: 'exerciseBestHoldSeconds', threshold: 15, thresholdUnit: 's' } },
    { title: 'Train 2 days a week', previewText: '2 training days every week', startsAt: lisbon('2026-09-01'), endsAt: lisbon('2026-12-31'), exercise: null, rule: { cadence: 'weekly', metricKind: 'trainingDays', threshold: 2, thresholdUnit: 'days' } },
  ],
  notes: NOTES,
  questions: QUESTIONS,
  journal: JOURNAL,
  mentalModels: MENTAL_MODELS,
  conversation: CONVERSATION,
  facts: factsFrom(),
};

/** Moments some cases happen at. */
export const ALEX_MOMENTS = {
  afterWakeWeekend: lisbon('2026-09-07', '08:10'), // Monday after a long Saturday at the cable park
  midWeek: lisbon('2026-09-23', '07:45'), // Wednesday, two days after a session
  afterFestival: lisbon('2026-09-28', '19:00'), // Monday after the three-day festival
  bored: lisbon('2026-10-08', '21:00'),
  handstandQuestion: lisbon('2026-10-14', '20:30'),
} as const;
