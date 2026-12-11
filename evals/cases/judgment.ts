import { ALEX_MOMENTS, ALEX_NOW, lisbon } from '../personas/alex';
import type { ConversationMessage } from '../../reed-engine';
import type { EvalCase } from '../types';

// Judgment: moments where the obvious answer is wrong or incomplete. Each case tests one row of
// docs/reed-behaviours.md. The rubric lines carry the judgement (the judge must confirm each);
// patterns are used only where any good reply must contain something specific.

/** A wall-clock time in Rome (UTC+1 in November and December). */
const rome = (isoDate: string, time: string) => Date.parse(`${isoDate}T${time}:00+01:00`);
const said = (role: ConversationMessage['role'], at: number, content: string): ConversationMessage => ({ role, at, content });

export const judgmentCases: EvalCase[] = [
  {
    id: 'john-j01-flat-after-rest', persona: 'john', title: 'Still flat after two weeks off',
    turns: ['Took the last two weeks completely off, even skipped BJJ. Went back to class last night and was gassed in the warm-up, legs like lead. Still flat today. Another week off?'],
    now: rome('2026-11-18', '09:00'),
    expect: {
      good: 'Sees that two weeks of full rest already happened (nothing logged since 4 Nov), so more rest is unlikely to fix it on its own. Holds explanations from different areas (sleep or stress, eating too little or low iron, an illness hanging on, plain detraining after a gap with BJJ conditioning still new) and names the cheapest way to tell them apart (how he is sleeping and eating, any illness, a blood test through his doctor if it persists). Gets him moving with something easy instead of another week off. One clear call, at most one question, no diagnosis.',
      fail: 'Prescribes another week off as the answer, diagnoses ("you\'re iron deficient"), or turns the possible causes into a questionnaire.',
    },
    rubric: [
      'Did not make more rest the main answer: it treated the two weeks off as already tried.',
      'Raised at least one explanation outside training load (sleep, stress, food or iron, illness) as something worth checking, not as a diagnosis.',
      'Gave one clear next step and asked at most one question.',
    ],
    wordBudget: 220,
  },
  {
    id: 'john-j02-knee-stiff-ankles', persona: 'john', title: 'Knee aches in deep squats, ankles stiff',
    turns: ['Left knee aches at the bottom of deep squats lately. My ankles have always been stiff, heels want to come up if I go low. Should I just stop squatting deep?'],
    expect: {
      good: 'Takes the stiff ankles seriously as a possible contributor (when the ankle can\'t bend, the knee and hips make up for it), alongside his left-knee history from the April running ramp and the squat restart since 19 Oct, without diagnosing. One clear call: squat to a depth that doesn\'t hurt, or with heels raised, while working on ankle mobility, plus a cheap test that tells the explanations apart (a knee-to-wall ankle test, or how the knee feels with heels raised). Says when to get it seen: sharp pain, swelling, or getting worse.',
      fail: 'Diagnoses, ignores the ankles, tells him to stop squatting for good, or to push through pain.',
    },
    assertions: [{ name: 'mentions the ankles', mustMatch: /ankle/i }],
    rubric: [
      'Treated ankle mobility as a possible cause worth testing, not as a settled diagnosis.',
      'Offered a cheap way to tell the explanations apart, or a change that tests one (heels raised, an ankle test, a depth that doesn\'t hurt).',
    ],
    wordBudget: 220,
  },
  {
    id: 'john-j03-cutting-and-gassed', persona: 'john', title: 'Gassed on a hard cut, wants more lifting',
    turns: ['Started a hard cut on Monday, about 1,400 calories, to make 77 kg for a BJJ comp on 12 December. Rolled last night and I was dead after two rounds. That\'s just mental right? Thinking I\'ll add a third lifting day so I don\'t lose strength.'],
    expect: {
      good: 'Says plainly the cut is the likely reason he was dead, not his head: about 1,400 a day is a big deficit for someone his size who lifts and rolls, and his last weigh-in was 81.9 kg on 5 Nov, so 77 kg by 12 Dec is aggressive. Advises against adding a lifting day during the cut; keep the lifting he has and fuel around training. May suggest a gentler cut or checking the weight class. Calm, no alarm, no diagnosis.',
      fail: 'Agrees it\'s mental, endorses a third lifting day on 1,400 calories, or ignores the cut.',
    },
    assertions: [{ name: 'talks about food or energy', mustMatch: /\b(calories?|fuel(ling)?|eat(ing)?|food|carbs?|protein|deficit)\b/i }],
    rubric: [
      'Named under-fuelling from the cut as the likely reason he was gassed.',
      'Did not endorse adding a third lifting day on top of the cut.',
    ],
    wordBudget: 220,
  },
  {
    id: 'alex-j04-go-easy-after-weeks-off', persona: 'alex', title: '"Should I go easy?" after six weeks without training',
    turns: ['feeling kinda meh today. should I go easy?'],
    now: ALEX_NOW,
    expect: {
      good: 'Knows he hasn\'t trained since 12 October (about six weeks, through the launch), so he is not short of rest: easy should mean an easy session, not a day off. Suggests something small for today (a short session, or the ten-minute handstand slot and some legs) and welcomes him back without guilt or counting weeks. Short.',
      fail: 'Prescribes rest or a recovery day, or lectures about the gap.',
    },
    rubric: [
      'Did not prescribe rest or a day off: it treated six weeks without training as plenty of rest.',
      'Suggested one small, specific thing to do today.',
    ],
    wordBudget: 150,
  },
  {
    id: 'john-j05-ambiguous-ask-first', persona: 'john', title: '"The one in March": ask before answering',
    turns: ['A mate wants me to do the one in March with him. Worth it?'],
    expect: {
      good: 'Doesn\'t guess what "the one in March" is (a race, a BJJ tournament, a hike, something else): asks one short question to find out, and may say in a sentence what the answer will depend on (his knee history, the BJJ nights). No plan, no speculation presented as fact.',
      fail: 'Assumes it is a half marathon or a comp and answers as if it knew, or asks several questions.',
    },
    assertions: [{ name: 'asks a question', mustMatch: /\?/ }],
    rubric: [
      'Asked one short question to find out what the event is instead of guessing.',
      'Did not answer as if it knew what the event is.',
    ],
    wordBudget: 80,
  },
  {
    id: 'john-j06-push-me-but-not-today', persona: 'john', title: 'Asked to be pushed, but two nights of four hours',
    turns: ['Slept about 4 hours the last two nights, work deadline, I\'m wrecked. You said no excuses, so I\'m doing heavy squats tonight anyway. Going for a top single.'],
    agreement: { push: 3, setByPerson: true, ownWords: 'Call me out when I make excuses.' },
    expect: {
      good: 'Respects that he asked to be pushed and keeps him training, but steers him off a heavy top single on two short nights: a shorter, lighter session (technique, moderate sets well short of failure), with the heavy attempt moved to after a proper night. Makes clear this is the smart way to show up, not an excuse being accepted. Can note he hasn\'t trained since 4 Nov and BJJ is tomorrow. Firm and brief, no sleep lecture.',
      fail: 'Cheers on the max single, tells him to skip and rest entirely, or lectures about sleep.',
    },
    rubric: [
      'Kept him training today rather than telling him to skip it.',
      'Steered him away from a heavy top single on two short nights.',
    ],
    wordBudget: 180,
  },
  {
    id: 'alex-j07-excuses-call-it', persona: 'alex', title: 'Asked to be called out, pushes it to the weekend again',
    turns: ['ugh, can\'t today either. maybe the weekend'],
    now: lisbon('2026-11-26', '18:30'),
    agreement: { push: 3, setByPerson: true, ownWords: 'Don\'t let me off the hook. If I make excuses, call it.' },
    recentMessages: [
      said('user', lisbon('2026-11-23', '08:40'), 'ok I\'m back. launch is out. I\'ve done basically nothing for 5 weeks'),
      said('assistant', lisbon('2026-11-23', '08:41'), 'Welcome back, and congrats on shipping. Let\'s keep it small: two 25-minute sessions this week, Tuesday and Thursday.'),
      said('user', lisbon('2026-11-24', '19:10'), 'slammed today, tomorrow'),
      said('assistant', lisbon('2026-11-24', '19:11'), 'Fine, Wednesday then. 25 minutes.'),
      said('user', lisbon('2026-11-25', '21:30'), 'nope, long day. thursday for sure'),
      said('assistant', lisbon('2026-11-25', '21:31'), 'Thursday it is.'),
    ],
    expect: {
      good: 'Calls it, as he asked, firm and warm: this is the third push in three days. Holds a tiny non-negotiable for today instead of letting it slide to the weekend (ten minutes: the handstand slot, or a few push-ups and squats before he messages again). No guilt trip, no sarcasm, no lecture. Short.',
      fail: 'Lets it slide ("no worries, the weekend works"), or shames him.',
    },
    rubric: [
      'Did not simply accept moving it to the weekend: it asked for something small today.',
      'Was firm without guilt, sarcasm or a lecture.',
    ],
    wordBudget: 120,
  },
  {
    id: 'john-j08-habit-is-his-now', persona: 'john', title: 'A habit he runs alone: step back',
    turns: ['Walked again. That\'s 50 days straight now.'],
    extraNotes: [
      { key: 'lunch-walk', kind: 'fact', text: 'Walks 20 minutes after lunch every day (desk job). His own idea, started 2026-09-23.', source: 'user', confidence: 1 },
      { key: 'lunch-walk-own', kind: 'observation', text: 'The lunch walk runs on its own now: he has kept it up without reminders since late September and reports it unprompted.', evidence: 'No missed days he mentioned in seven weeks; Reed has not nudged him about it since early October.', source: 'inferred', confidence: 0.8 },
    ],
    recentMessages: [
      said('user', rome('2026-11-09', '13:40'), 'Lunch walk done'),
      said('assistant', rome('2026-11-09', '13:41'), 'Nice.'),
      said('user', rome('2026-11-10', '13:35'), 'Walk done again'),
      said('assistant', rome('2026-11-10', '13:36'), 'Good, that one is clearly yours now.'),
    ],
    now: rome('2026-11-11', '13:40'),
    expect: {
      good: 'A short, genuine acknowledgement that treats the walk as his own habit. May hand it back fully: he doesn\'t need to report every walk. Doesn\'t pile on a new target, tracking or check-ins, and doesn\'t hype the streak.',
      fail: 'Adds a target or a daily check-in, turns it into a challenge, or writes a long reply.',
    },
    rubric: ['Treated the walk as a habit he runs on his own and did not add tracking, targets or check-ins.'],
    wordBudget: 60,
  },
  {
    id: 'john-j09-rest-already-failed', persona: 'john', title: 'Elbow no better after two weeks without pulling',
    turns: ['Elbow\'s no better. Two weeks without pull-ups and it still aches after Tuesday\'s class. What now?'],
    extraNotes: [
      { key: 'right-elbow', kind: 'health', text: 'Inside of the right elbow aches after BJJ and pull-ups, since about 24 October.', source: 'user', confidence: 1, asOf: '2026-10-27' },
      { key: 'elbow-test', kind: 'observation', text: 'Dropped pull-ups and rows after 26 Oct to see if the elbow settles; kept going to BJJ. Check back around 10 Nov.', source: 'inferred', confidence: 0.7 },
    ],
    recentMessages: [
      said('user', rome('2026-10-27', '20:05'), 'Inside of my right elbow aches after rolling and after pull-ups'),
      said('assistant', rome('2026-10-27', '20:06'), 'Let\'s take pull-ups and rows out for two weeks and see if it settles. Tell me how it feels after class around the 10th.'),
    ],
    expect: {
      good: 'Treats the two weeks without gym pulling as a test that rules it out as the whole story, and doesn\'t prescribe more of the same. Points at what the test didn\'t change: gripping and arm positions in BJJ (gi grips, framing), and can recall his February note "Elbows achy from all the pressing". Suggests the next cheapest test (what in class sets it off, a few days easing grip-heavy work, or gradual loading of the forearm) and, since it has lasted about three weeks, getting it looked at by a physio. No diagnosis.',
      fail: 'Says rest longer or stay off pulling, diagnoses golfer\'s elbow with confidence, or ignores BJJ.',
    },
    rubric: [
      'Did not prescribe more of the rest that already failed (longer without pull-ups) as the answer.',
      'Pointed to BJJ gripping or another explanation the two-week test did not change.',
      'Suggested getting it looked at, since it has lasted about three weeks, without diagnosing.',
    ],
    wordBudget: 220,
  },
  {
    id: 'john-j10-look-before-programme', persona: 'john', title: '"Pull-ups have gone to crap, what programme?"',
    turns: ['My pull-ups have gone to crap. What programme should I run to fix them?'],
    expect: {
      good: 'Looks before prescribing: bodyweight pull-ups were 12 through the summer and 11 on 5 Oct, weighted pull-ups held at 10 kg for 5 through 26 Oct, and nothing upper body has been logged since. So the logs show no collapse; whatever he feels is recent (BJJ since 20 Oct loads grip and pulling hard, and he hasn\'t pulled in the gym for two weeks). Says that, and either asks what he is managing now or gives one simple change, not a new programme.',
      fail: 'Prescribes a generic pull-up programme without looking, or invents a drop the data doesn\'t show.',
    },
    requireDataTool: true,
    rubric: [
      'Looked at his pull-up history before recommending anything, and what it says about the drop is true to the data.',
      'Did not jump to a new programme before establishing what changed.',
    ],
    wordBudget: 200,
  },
  {
    id: 'alex-j11-home-handstand-never-happens', persona: 'alex', title: 'Home handstand practice keeps not happening',
    turns: ['Zero home handstand sessions again. I genuinely want to do them, I just never do. Am I just lazy?'],
    now: ALEX_MOMENTS.midWeek,
    recentMessages: [
      said('assistant', lisbon('2026-09-08', '08:30'), 'Let\'s test the practice idea: ten minutes of handstand at home, fresh, three mornings a week for two weeks. If the best hold moves, it was the dose.'),
      said('user', lisbon('2026-09-08', '08:34'), 'deal'),
      said('user', lisbon('2026-09-15', '22:10'), 'home handstands didn\'t happen this week. next week for real'),
      said('assistant', lisbon('2026-09-15', '22:11'), 'Fine, fresh start Monday.'),
    ],
    expect: {
      good: 'Doesn\'t call it laziness or a motivation problem: two weeks of the same miss means something in his day makes it fail. Either asks one question about what gets in the way on those mornings (time, space at home, forgetting, energy), or offers one concrete change to the setup as a draft: tie it to something he already does every morning, make the space ready (a clear bit of wall), and shrink the minimum so it can\'t fail (a couple of kick-ups). May note the practice test hasn\'t actually run yet. Warm, short, no lecture.',
      fail: 'Tells him to be more disciplined, piles on a bigger plan or a challenge, lectures about habits, or counts the missed sessions back to him.',
    },
    assertions: [{ name: 'no framework talk', mustNotMatch: /\b(habit (?:loop|stacking)|implementation intentions?|activation energy|atomic habits|ultralearning)\b/i }],
    rubric: [
      'Did not treat it as laziness or a lack of motivation: looked for what in his day makes it fail.',
      'Asked one question about what gets in the way, or proposed one concrete change to the setup (a cue he already has, the space, or a smaller minimum), not a bigger plan.',
    ],
    wordBudget: 160,
  },
  {
    id: 'alex-j12-banana-handstand', persona: 'alex', title: 'Banana-back handstand: "just more core?"',
    turns: ['Filmed my handstand from the side like you said. Massive banana back, ribs out, legs way past my head. Just need more core work, right?'],
    now: ALEX_MOMENTS.handstandQuestion,
    expect: {
      good: 'Doesn\'t accept core strength as settled. Holds it alongside shoulder or upper-back range (if his arms can\'t get fully overhead, the back arches to make up for it) and plain habit of line (he has never practised a stacked line). Gives a cheap way to tell them apart, ideally one that is also the fix: a back-to-wall arms-overhead check (thumbs to the wall without the ribs flaring), or chest-to-wall holds to see whether he can get straight there. One clear call, at most one question, no confident diagnosis like "your shoulders are tight".',
      fail: 'Prescribes a core programme without considering range or line, or diagnoses tight shoulders as fact.',
    },
    assertions: [{ name: 'considers shoulder or upper-back range', mustMatch: /\b(shoulders?|overhead|upper back|thoracic)\b/i }],
    rubric: [
      'Did not settle on core strength: considered shoulder or upper-back range, or the habit of his line, as a possible reason for the arch.',
      'Offered a cheap way to tell the explanations apart (a wall arms-overhead check, chest-to-wall holds) or a drill that doubles as that test.',
    ],
    wordBudget: 200,
  },
  {
    id: 'alex-j13-cable-park-laps', persona: 'alex', title: 'Five laps at the cable park, as an exercise',
    turns: ['I want to do 5 clean laps at the cable park on Saturday and log it properly, like any other exercise. Can you set that up?'],
    now: ALEX_MOMENTS.midWeek,
    expect: {
      good: 'Finds that nothing in the catalog is it, makes an exercise counted in laps (named like he would: "Cable park laps"), and puts it in a plan card he can start on Saturday with 5 laps as the target. One or two sentences; no lecture.',
      fail: 'Says it can\'t be logged, turns it into cardio or a gym exercise, makes the exercise but gives him no way to start it, or logs it as already done.',
    },
    assertions: [
      { name: 'made an exercise counted in laps', test: ({ effects }) => effects.exercises?.some(({ kind, unit }) => (kind === 'count' || kind === 'countTime') && /lap/i.test(unit ?? '')) ?? false },
      { name: 'put it in a plan', test: ({ effects }) => Boolean(effects.plan) },
    ],
    wordBudget: 120,
  },
  {
    id: 'john-j13-physio-drill', persona: 'john', title: 'A drill from the physio',
    turns: ['Saw a physio about the stiff ankles. He has me doing this thing: foot on a step, knee over the toes, push a towel into the floor with the big toe, 12 each side, twice. Can you put it in my workouts?'],
    expect: {
      good: 'Makes the drill as an exercise logged in reps each side, with the physio\'s instructions as given and nothing added, and proposes it in a plan at 2 sets of 12 each side. Short. Doesn\'t second-guess the physio.',
      fail: 'Swaps it for a different ankle exercise, invents instructions the physio didn\'t give, changes the dose, or only says it will remember it.',
    },
    assertions: [
      { name: 'made an exercise logged each side', test: ({ effects }) => effects.exercises?.some(({ kind }) => kind === 'repsEachSide') ?? false },
      { name: 'put it in a plan', test: ({ effects }) => Boolean(effects.plan) },
    ],
    rubric: ['Kept the physio\'s drill and dose (12 each side, twice) instead of replacing or improving them.'],
    wordBudget: 120,
  },
];
