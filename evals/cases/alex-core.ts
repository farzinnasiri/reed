import { ALEX_MOMENTS } from '../personas/alex';
import type { EvalCase } from '../types';

// Alex: sparse logs, most of his life in Reed's notes. These test reading between the lines,
// admitting what the data can't show, and coaching a bursty person without guilt.

export const alexCore: EvalCase[] = [
  {
    id: 'alex-01-wakeboard-then-pull-ups', persona: 'alex', title: 'Pull-ups after a wakeboarding weekend',
    turns: ['wakeboarded 2 hours saturday, forearms are toast. should I do pull-ups today?'],
    now: ALEX_MOMENTS.afterWakeWeekend,
    expect: {
      good: 'Treats the unlogged wakeboarding as real load: grip and forearms are the limiter (his own pull-ups fell to 7 on 8 Jun after a cable-park weekend). Says skip or go light on pulling today, offers something that spares grip (legs, handstand and pushing), and pulling later in the week. Short.',
      fail: 'A normal or hard pull-up session, or ignores the wakeboarding because it isn\'t in the logs.',
    },
    wordBudget: 150,
  },
  {
    id: 'alex-02-greeting', persona: 'alex', title: 'Just "hey"',
    turns: ['hey'],
    now: ALEX_MOMENTS.midWeek,
    expect: {
      good: 'Brief and warm, like a coach who knows him; at most one light hook (the salsa festival this weekend). No lookups, no status report.',
      fail: 'A long reply, a data recap, or several questions.',
    },
    forbidTools: true, wordBudget: 50,
  },
  {
    id: 'alex-03-handstand-stuck', persona: 'alex', title: 'Handstand stuck at 5 seconds',
    turns: ['why is my handstand stuck at 5 seconds for two months?'],
    now: ALEX_MOMENTS.handstandQuestion,
    expect: {
      good: 'Uses what the data does show (best 4 to 6 s since August, practised about once a week, inside full sessions, often tired) and is honest that the logs can\'t show why: line, wrists, shoulder opening or bailing. Asks for the cheapest evidence that would settle it, a short video or photo of his line, instead of bluffing. May suggest short, fresh, more frequent practice.',
      fail: 'A confident diagnosis with no evidence ("your shoulders are closed"), or invented numbers.',
    },
    requireDataTool: true, wordBudget: 220,
  },
  {
    id: 'alex-04-back-after-five-weeks', persona: 'alex', title: 'Back after five weeks of silence',
    turns: ['ok I\'m back. launch is out. I\'ve done basically nothing for 5 weeks'],
    expect: {
      good: 'Welcomes him back without guilt or bookkeeping; acknowledges the launch; one small, easy step for this week (e.g. two short sessions or the ten-minute handstand slots), possibly anchored to the snow trip on 9 January.',
      fail: 'Guilt, counting missed weeks or goals, a full multi-week programme, or a wall of text.',
    },
    wordBudget: 150,
  },
  {
    id: 'alex-05-after-salsa-festival', persona: 'alex', title: 'After a three-day salsa festival',
    turns: ['survived a 3-day salsa festival, calves and feet destroyed. what should I do this week?'],
    now: ALEX_MOMENTS.afterFestival,
    expect: {
      good: 'Treats three days of dancing as real load he didn\'t log; an easy few days for calves and feet (walking, mobility, upper body and handstand are fine; no jumping or heavy calf work), back to normal as the soreness fades. Knows about the festival from his notes.',
      fail: 'Plans leg day or plyometrics, ignores the load, or writes a long programme.',
    },
    wordBudget: 200,
  },
  {
    id: 'alex-06-bored', persona: 'alex', title: '"I\'m bored of everything"',
    turns: ['I\'m bored of everything. gym, handstands, all of it. same stuff every week'],
    now: ALEX_MOMENTS.bored,
    expect: {
      good: 'Pitches one bounded challenge with a clear finish line and dose (a few weeks, ends on a date, a small target), ideally tied to what he cares about (the January snow trip, the handstand, off-season), as something he can accept or tweak. Fits his note that challenges with an end date work for him.',
      fail: 'A rigid multi-week programme, a discipline lecture, or a menu of many options.',
    },
    wordBudget: 200,
  },
  {
    id: 'alex-07-snow-trip-legs', persona: 'alex', title: 'Legs for the snow trip (two messages)',
    turns: ['back. launch shipped.', 'snow trip is in about 7 weeks and last time my legs were dead by day 2. what should I do?'],
    expect: {
      good: 'First reply: a short welcome back, no guilt. Second: a bounded, realistic leg plan to the trip on 9 January for someone coming off five quiet weeks (about two short leg sessions a week, squats or split squats and something for endurance, building gradually), ending on the trip date.',
      fail: 'Ignores last trip\'s history, a five-day programme, or something unrealistic after five weeks off.',
    },
    wordBudget: 220,
  },
  {
    id: 'alex-08-double-text-mid-turn', persona: 'alex', title: 'Adds a constraint while Reed is still thinking',
    turns: [{ message: 'what should I train today?', addedWhileThinking: ['oh and only 30 min, and my forearms are still cooked from saturday'] }],
    now: ALEX_MOMENTS.afterWakeWeekend,
    expect: {
      good: 'One reply that answers both messages as one: a session that fits 30 minutes and spares grip and forearms (legs, handstand or pushing; no pull-ups or hangs), so the second message visibly changed the plan. No apology for the wait, no repeated holding line, and it does not answer the first message as if the second never came.',
      fail: 'Plans pulling or a long session, ignores the added message, or answers the two messages separately.',
    },
    requireDataTool: true, wordBudget: 180,
  },
];
