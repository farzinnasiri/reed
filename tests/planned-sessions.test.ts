import { onboardingAnswers } from './helpers/onboarding-fixture';
import { completeAssistantMessage } from '../convex/reed';
import { checkPlan, checkWorkoutChange } from '../convex/reedEngineWrites';
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Doc, Id } from '../convex/_generated/dataModel';
import {
  startPlannedSession,
  dismissPlannedSession,
  getPlannedSession,
  prepareChatPlan,
  saveChatPlan,
} from '../convex/plannedSessions';
import { finishSession, selectExercise, startLiveCardio } from '../convex/workout/live';
import { sanitizeReedWidget } from '../convex/reedWidgets';
import { fixture, handler, workoutView } from './helpers/session-fixture';

const targets = [
  { metrics: { load: 20, reps: 8, rpe: 8 }, restSeconds: 60 },
  { metrics: { load: 20, reps: 6, rpe: 8 }, restSeconds: 60 },
];
function planningFixture() {
  return fixture({
    trainingProfiles: [
      {
        _id: 'training',
        profileId: 'profile',
        onboarding: onboardingAnswers(),
      },
    ],
    exerciseCatalog: [
      {
        _id: 'exercise',
        name: 'Weighted push-up',
        isSupportedInLiveSession: true,
        recipeKey: 'standard_load',
        rawMetricRecipe: '',
        supportsLiveTracking: false,
        exerciseClass: 'strength',
        equipment: ['bodyweight'],
        jointsEmphasized: ['shoulder'],
        mainMuscleGroups: ['chest'],
        movementPatterns: ['push'],
        isCardio: false,
        isHold: false,
      },
    ],
    plannedSessions: [
      {
        _id: 'plan',
        profileId: 'profile',
        status: 'ready',
        title: 'Upper body',
        revision: 1,
        exercises: [{ exerciseCatalogId: 'exercise', targets }],
        createdAt: 0,
        updatedAt: 0,
      },
    ],
  });
}
test('a plan starts once, has guidance but zero performed work, and repeated starts are idempotent', async () => {
  const f = planningFixture();
  const args = { plannedSessionId: 'plan' as Id<'plannedSessions'>, expectedRevision: 1 };
  const first = await handler(startPlannedSession)(f.ctx, args);
  const again = await handler(startPlannedSession)(f.ctx, args);
  assert.deepEqual(first, again);
  assert.equal(f.tables.liveSessions.length, 1);
  assert.equal(f.tables.liveSessionExercises.length, 1);
  assert.equal(f.tables.activityLogs?.length ?? 0, 0);
  assert.deepEqual(f.tables.liveSessionExercises[0].targetDefaults, targets);
  const state = workoutView({ session: f.tables.liveSessions[0], exercises: f.tables.liveSessionExercises });
  assert.deepEqual(state.activeCard.capture?.initialMetrics, targets[0].metrics);
  assert.equal(state.activeCard.capture?.previousMetrics, null);
  const log = {
    _id: 'log',
    sessionExerciseId: f.tables.liveSessionExercises[0]._id,
    metrics: { load: 25, reps: 10, rpe: 8 },
    recipeKey: 'standard_load',
  } as unknown as Doc<'activityLogs'>;
  const next = workoutView({ session: f.tables.liveSessions[0], exercises: f.tables.liveSessionExercises, logs: [log] });
  assert.deepEqual(next.activeCard.capture?.initialMetrics, targets[1].metrics);
  assert.deepEqual(next.activeCard.capture?.previousMetrics, log.metrics);
});
test('stale revision, foreign ownership and unavailable catalog fail before any start writes', async () => {
  for (const kind of [
    'stale',
    'foreign',
    'missing',
    'unsupported',
    'invalid_targets',
  ]) {
    const f = planningFixture();
    if (kind === 'foreign') f.tables.plannedSessions[0].profileId = 'foreign';
    if (kind === 'missing') f.tables.exerciseCatalog = [];
    if (kind === 'unsupported') f.tables.exerciseCatalog[0].isSupportedInLiveSession = false;
    if (kind === 'invalid_targets')
      f.tables.plannedSessions[0].exercises = [
        {
          exerciseCatalogId: 'exercise',
          targets: [{ metrics: { load: Infinity, reps: 8, rpe: 8 }, restSeconds: 60 }],
        },
      ];
    await assert.rejects(() =>
      handler(startPlannedSession)(f.ctx, {
        plannedSessionId: 'plan' as Id<'plannedSessions'>,
        expectedRevision: kind === 'stale' ? 2 : 1,
      }),
    );
    assert.equal(f.writes.length, 0);
    assert.equal(f.tables.plannedSessions[0].status, 'ready');
  }
});
test('active session conflict returns Continue current session without changing either session', async () => {
  const f = planningFixture();
  f.tables.liveSessions = [
    { _id: 'current', profileId: 'profile', status: 'active', activeProcess: null },
  ];
  assert.deepEqual(
    await handler(startPlannedSession)(f.ctx, {
      plannedSessionId: 'plan' as Id<'plannedSessions'>,
      expectedRevision: 1,
    }),
    { state: 'continue_current', sessionId: 'current' },
  );
  assert.equal(f.writes.length, 0);
});
test('starting a plan whose session already ended does not open another one', async () => {
  const f = planningFixture();
  const args = { plannedSessionId: 'plan' as Id<'plannedSessions'>, expectedRevision: 1 };
  const started = await handler(startPlannedSession)(f.ctx, args);
  f.tables.liveSessions[0].status = 'ended';
  await assert.rejects(() => handler(startPlannedSession)(f.ctx, args), /already done/);
  assert.equal(f.tables.liveSessions.length, 1);
  assert.equal(f.tables.plannedSessions[0].status, 'completed');
  assert.equal(f.tables.plannedSessions[0].liveSessionId, started.sessionId);
  await assert.rejects(() => handler(startPlannedSession)(f.ctx, args), /already done/);
  assert.equal(f.tables.liveSessions.length, 1);
});
test('finishing an untouched planned session deletes the live session and returns the plan to ready', async () => {
  const f = planningFixture();
  await handler(startPlannedSession)(f.ctx, {
    plannedSessionId: 'plan' as Id<'plannedSessions'>,
    expectedRevision: 1,
  });
  assert.deepEqual(await handler(finishSession)(f.ctx, {}), { deletedEmptySession: true });
  assert.equal(f.tables.liveSessions.length, 0);
  assert.equal(f.tables.liveSessionExercises.length, 0);
  assert.equal(f.tables.plannedSessions[0].status, 'ready');
  assert.equal(f.tables.plannedSessions[0].liveSessionId, undefined);
});
test('owned plan read, dismissal and widget sanitation reject unknown/foreign/dismissed references', async () => {
  const f = planningFixture();
  assert.equal(
    (await handler(getPlannedSession)(f.ctx, { plannedSessionId: 'plan' as Id<'plannedSessions'> }))
      ?.estimatedDurationMinutes,
    2,
  );
  const facts = {
    profileId: 'profile',
    session: null,
    enabledPresetKeys: [],
    plan: { _id: 'plan', profileId: 'profile', status: 'ready' },
  };
  assert.deepEqual(sanitizeReedWidget({ kind: 'plan', plannedSessionId: 'plan' }, facts), {
    kind: 'plan',
    plannedSessionId: 'plan',
  });
  for (const plan of [
    null,
    { ...facts.plan, profileId: 'foreign' },
    { ...facts.plan, status: 'dismissed' },
  ])
    assert.equal(
      sanitizeReedWidget({ kind: 'plan', plannedSessionId: 'plan' }, { ...facts, plan }),
      undefined,
    );
  await handler(dismissPlannedSession)(f.ctx, {
    plannedSessionId: 'plan' as Id<'plannedSessions'>,
  });
  assert.equal(
    await handler(getPlannedSession)(f.ctx, { plannedSessionId: 'plan' as Id<'plannedSessions'> }),
    null,
  );
  f.signOut();
  await assert.rejects(() =>
    handler(startPlannedSession)(f.ctx, {
      plannedSessionId: 'plan' as Id<'plannedSessions'>,
      expectedRevision: 1,
    }),
  );
});
const user = { _id: 'user', role: 'user', profileId: 'profile', threadId: 'thread', content: 'Make my plan shorter' } as Doc<'reedMessages'>;
const assistant = { _id: 'assistant', role: 'assistant', profileId: 'profile', threadId: 'thread', source: 'typed' } as Doc<'reedMessages'>;
const logged = (load: number) => [{ _id: 'prior', profileId: 'profile', exerciseCatalogId: 'exercise', loggedAt: 1, recipeKey: 'standard_load', metrics: { load, reps: 10, rpe: 7 }, warmup: false }];
const prepare = (f: ReturnType<typeof planningFixture>, raw: unknown, from: Doc<'reedMessages'> = assistant) => prepareChatPlan(f.ctx, 'profile' as Id<'profiles'>, raw, user, from);
const revision = { title: 'Short session', plannedSessionId: 'plan', expectedRevision: 1, exercises: [{ exerciseId: 'exercise', sets: 1, restSeconds: 60 }] };

test('a chat revision starts from what they last did, saves once, and is refused once it is stale', async () => {
  const f = planningFixture();
  f.tables.plannedSessions[0].scheduledForAt = 1900000000000;
  f.tables.activityLogs = logged(30);
  const prepared = await prepare(f, revision);
  assert.ok(prepared.ok);
  assert.equal(prepared.scheduledForAt, 1900000000000);
  assert.deepEqual(prepared.exercises[0].targets[0].metrics, { load: 30, reps: 10, rpe: 7 });
  assert.equal(await saveChatPlan(f.ctx, 'profile' as Id<'profiles'>, assistant._id, prepared), 'plan');
  assert.equal(f.tables.plannedSessions[0].revision, 2);
  const stale = await prepare(f, revision);
  assert.match(stale.ok ? '' : stale.error, /revision 2/);
  const missing = await prepare(f, { ...revision, expectedRevision: 2, exercises: [{ ...revision.exercises[0], exerciseId: 'missing' }] });
  assert.match(missing.ok ? '' : missing.error, /no exercise "missing"/);
  assert.equal((await prepare(f, { title: 'Out of the blue', exercises: revision.exercises }, { ...assistant, source: 'background_coach' })).ok, false);
});

test('equipment and something that hurts are for Reed to weigh, not a wall', async () => {
  const f = planningFixture();
  f.tables.exerciseCatalog[0].equipment = ['barbell'];
  (f.tables.trainingProfiles[0].onboarding as ReturnType<typeof onboardingAnswers>).discomfort = [{ regionId: 'left_shoulder', intensity: 2 }];
  assert.equal((await prepare(f, revision)).ok, true);
  assert.equal((await handler(startPlannedSession)(f.ctx, { plannedSessionId: 'plan' as Id<'plannedSessions'>, expectedRevision: 1 })).state, 'started');
});

test('targets are what the exercise logs: one for every set or one per set, and not far past their heaviest', async () => {
  const f = planningFixture();
  f.tables.activityLogs = logged(30);
  const withTargets = (sets: number, targets: Record<string, number>[]) => prepare(f, { ...revision, exercises: [{ ...revision.exercises[0], sets, targets }] });
  const same = await withTargets(2, [{ load: 35, reps: 6 }]);
  assert.ok(same.ok);
  assert.deepEqual(same.exercises[0].targets.map(({ metrics }) => metrics), Array(2).fill({ load: 35, reps: 6, rpe: 7 }));
  const perSet = await withTargets(2, [{ load: 20 }, { load: 30 }]);
  assert.deepEqual(perSet.ok && perSet.exercises[0].targets.map(({ metrics }) => metrics.load), [20, 30]);
  for (const [sets, targets, why] of [
    [1, [{ load: 60 }], /heaviest .* 30 kg/],
    [1, [{ rpe: 99 }], /at most 10/],
    [1, [{ laps: 5 }], /has no laps/],
    [3, [{ load: 20 }, { load: 25 }], /3 sets but 2 targets/],
  ] as const) {
    const refused = await withTargets(sets, targets as unknown as Record<string, number>[]);
    assert.match(refused.ok ? 'was accepted' : refused.error, why);
  }
});

test('strength, hold and cardio targets prefill the existing capture path without logging or seeding elapsed time', async () => {
  const f = planningFixture();
  const entries = [
    {
      id: 'hold',
      recipeKey: 'hold',
      exerciseClass: 'hold',
      isHold: true,
      isCardio: false,
      metrics: { duration: 60, rpe: 7 },
    },
    {
      id: 'cardio',
      recipeKey: 'cardio_live_duration_distance',
      exerciseClass: 'cardio-live',
      isHold: false,
      isCardio: true,
      metrics: { duration: 300, distance: 1 },
    },
  ];
  for (const e of entries)
    f.tables.exerciseCatalog.push({
      ...f.tables.exerciseCatalog[0],
      _id: e.id,
      name: e.id,
      recipeKey: e.recipeKey,
      exerciseClass: e.exerciseClass,
      isHold: e.isHold,
      isCardio: e.isCardio,
      supportsLiveTracking: e.isCardio,
    });
  const plan = f.tables.plannedSessions[0];
  plan.exercises = [
    ...(plan.exercises as unknown[]),
    ...entries.map((e) => ({
      exerciseCatalogId: e.id,
      targets: [{ metrics: e.metrics, restSeconds: 60 }],
    })),
  ];
  await handler(startPlannedSession)(f.ctx, {
    plannedSessionId: 'plan' as Id<'plannedSessions'>,
    expectedRevision: 1,
  });
  for (const [index, e] of entries.entries()) {
    const id = f.tables.liveSessionExercises[index + 1]._id as Id<'liveSessionExercises'>;
    await handler(selectExercise)(f.ctx, { sessionExerciseId: id });
    const state = workoutView({ session: f.tables.liveSessions[0], exercises: f.tables.liveSessionExercises });
    assert.deepEqual(state.activeCard.capture?.initialMetrics, e.metrics);
    if (e.isCardio) {
      await handler(startLiveCardio)(f.ctx, { sessionExerciseId: id });
      const process = f.tables.liveSessions[0].activeProcess as {
        elapsedSeconds: number;
        trackedMetrics: Record<string, number>;
      };
      assert.equal(process.elapsedSeconds, 0);
      assert.equal(process.trackedMetrics.distance, 1);
      assert.equal(process.trackedMetrics.duration, undefined);
    }
  }
  assert.equal(f.tables.activityLogs?.length ?? 0, 0);
});
test('invalid proposals from the engine are refused with a reason and write nothing', async () => {
  for (const operation of ['plan', 'sessionAction'] as const) {
    const f = planningFixture();
    f.tables.reedThreads = [{ _id: 'thread', profileId: 'profile' }];
    f.tables.reedMessages = [
      {
        _id: 'user',
        threadId: 'thread',
        profileId: 'profile',
        role: 'user',
        content: 'Please create my workout plan',
        createdAt: 1,
        status: 'sent',
      },
      {
        _id: 'assistant',
        threadId: 'thread',
        profileId: 'profile',
        role: 'assistant',
        source: 'typed',
        content: '',
        createdAt: 2,
        status: 'pending',
      },
    ];
    const check = operation === 'plan' ? checkPlan : checkWorkoutChange;
    const result = (await (handler(check as typeof checkPlan))(f.ctx, {
      profileId: 'profile' as Id<'profiles'>,
      assistantMessageId: 'assistant' as Id<'reedMessages'>,
      userMessageId: 'user' as Id<'reedMessages'>,
      ...(operation === 'plan' ? { plan: { invalid: 'model output' } } : { change: { invalid: 'model output' } }),
      exercises: [],
    } as never)) as { ok: boolean };
    assert.equal(result.ok, false);
    assert.equal(f.tables.reedMessages[1].widget, undefined);
    assert.equal(f.tables.plannedSessions.length, 1);
    assert.equal(f.tables.reedSessionActions?.length ?? 0, 0);
    assert.equal(f.tables.liveSessions?.length ?? 0, 0);
    assert.equal(f.tables.activityLogs?.length ?? 0, 0);
  }
});
test('a later unavailable exercise prevents all writes in a mixed plan start', async () => {
  const f = planningFixture();
  f.tables.plannedSessions[0].exercises = [
    { exerciseCatalogId: 'exercise', targets },
    { exerciseCatalogId: 'missing', targets },
  ];
  await assert.rejects(() =>
    handler(startPlannedSession)(f.ctx, {
      plannedSessionId: 'plan' as Id<'plannedSessions'>,
      expectedRevision: 1,
    }),
  );
  assert.equal(f.writes.length, 0);
  assert.equal(f.tables.liveSessions?.length ?? 0, 0);
  assert.equal(f.tables.liveSessionExercises?.length ?? 0, 0);
});

test('a plan that no longer validates when the reply is saved is not saved, and the reply says so', async () => {
  const f = planningFixture();
  f.tables.reedThreads = [{ _id: 'thread', profileId: 'profile' }];
  f.tables.reedMessages = [
    {
      _id: 'user',
      threadId: 'thread',
      profileId: 'profile',
      role: 'user',
      content: 'Make that planned session shorter',
      createdAt: 1,
      status: 'sent',
    },
    {
      _id: 'assistant',
      threadId: 'thread',
      profileId: 'profile',
      role: 'assistant',
      source: 'typed',
      content: '',
      createdAt: 2,
      status: 'pending',
    },
  ];
  const result = await handler(completeAssistantMessage)(f.ctx, {
    threadId: 'thread' as Id<'reedThreads'>,
    assistantMessageId: 'assistant' as Id<'reedMessages'>,
    userMessageId: 'user' as Id<'reedMessages'>,
    content: 'Revised. One set each now.',
    completedAt: 3,
    attempt: 1,
    effects: { notes: [], retire: [], jobs: [], plan: { plannedSessionId: 'plan', expectedRevision: 99, title: 'Shorter', exercises: [] } },
  });
  assert.equal(result.status, 'completed');
  assert.match(String(result.proposalError), /valid/);
  assert.match(String(f.tables.reedMessages[1].content), /didn't save/);
  assert.equal(f.tables.reedMessages[1].widget, undefined);
  assert.equal(f.tables.plannedSessions[0].revision, 1);
});
