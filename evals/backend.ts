import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { convexTest } from 'convex-test';
import { internal } from '../convex/_generated/api';
import type { Id } from '../convex/_generated/dataModel';
import schema from '../convex/schema';
import { placeGoal } from '../convex/goals';
import { ONBOARDING_SCHEMA_VERSION } from '../domains/profile/onboarding';
import { confidenceFromScore, scopeForKind } from '../convex/memoryModelValues';
import { explanationBeliefKey } from '../convex/questions';
import catalog from '../exports/exercise_catalog_live_raw.json';
import type { PersonaSnapshot } from './types';

// A persona's world as it stood at one moment, in an in-memory Convex backend (convex-test).
// The engine's ports then run the production queries against it (convex/reedEngineData.ts and
// friends), so tool output, analyses, goal progress and the journey summary are exactly what
// the app would produce for the same data. Nothing here talks to a deployment.
//
// Known differences from a deployment: full-text search is an approximation of Convex's BM25
// ranking (patches/convex-test@0.0.76.patch; plain convex-test returns matches unranked), and
// the exercise catalogue is the snapshot in exports/exercise_catalog_live_raw.json.

type Backend = ReturnType<typeof convexTest>;
export type PersonaBackend = { persona: PersonaSnapshot; now: number; t: Backend; profileId: Id<'profiles'> };

const CONVEX_DIR = join(__dirname, '../convex');

function convexModules() {
  const walk = (dir: string): string[] => readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
  const modules: Record<string, () => Promise<unknown>> = {};
  for (const file of walk(CONVEX_DIR)) {
    if (!/\.(ts|js)$/.test(file) || /\.(test|d)\.ts$/.test(file)) continue;
    modules[`./${relative(CONVEX_DIR, file).split('\\').join('/')}`] = () => import(file);
  }
  return modules;
}

const CATALOG = [...(catalog as Array<Record<string, unknown> & { _creationTime: number }>)].sort((a, b) => a._creationTime - b._creationTime);

/**
 * Some backend code reads the clock itself (the journey summary, document creation times). It
 * runs with the clock set to the persona's moment, so a snapshot doesn't change with the date
 * the eval runs on. Only while loading: cases run after every backend is built.
 */
async function withClock<T>(at: number, run: () => Promise<T>): Promise<T> {
  const realNow = Date.now;
  Date.now = () => at;
  try {
    return await run();
  } finally {
    Date.now = realNow;
  }
}

const localIso = (at: number, timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at));

async function build(persona: PersonaSnapshot, now: number): Promise<PersonaBackend> {
  const t = convexTest(schema, convexModules() as never);
  const before = <T extends { at: number }>(rows: T[]) => rows.filter(row => row.at < now);
  const today = localIso(now, persona.timeZone);

  const profileId = await withClock(persona.createdAt, () => t.run(async ctx => {
    for (const { _id: _ignoredId, _creationTime: _ignoredTime, ...row } of CATALOG) await ctx.db.insert('exerciseCatalog', row as never);
    const id = await ctx.db.insert('profiles', {
      authUserId: `eval|${persona.key}`,
      email: `${persona.key}@eval.invalid`,
      displayName: persona.displayName,
      timeZone: persona.timeZone,
      onboardingCompletedAt: persona.createdAt,
      onboardingVersion: ONBOARDING_SCHEMA_VERSION,
      updatedAt: persona.createdAt,
    });
    await ctx.db.insert('trainingProfiles', { onboarding: persona.onboarding, profileId: id, profilingConsent: true, source: 'manual', updatedAt: persona.createdAt, version: 1 });
    return id;
  }));

  await withClock(now, async () => {
    // The seed's own writers, so sets carry the same derived fields the dev seed gives them.
    const previous = process.env.REED_DEV_SEED;
    process.env.REED_DEV_SEED = '1';
    try {
      const sessions = persona.year.sessions.filter(session => session.startedAt + session.minutes * 60_000 < now);
      await t.mutation(internal.devSeed.insertWeights, { profileId, weights: before(persona.year.weights) });
      for (let index = 0; index < sessions.length; index += 20) await t.mutation(internal.devSeed.insertSessions, { profileId, sessions: sessions.slice(index, index + 20) });
      await t.mutation(internal.devSeed.insertQuickLogs, { profileId, logs: before(persona.year.quickLogs) });
    } finally {
      if (previous === undefined) delete process.env.REED_DEV_SEED;
      else process.env.REED_DEV_SEED = previous;
    }

    await t.run(async ctx => {
      for (const { exercise, ...goal } of persona.goals.filter(goal => goal.startsAt < now)) {
        const row = exercise ? await ctx.db.query('exerciseCatalog').withIndex('by_supported_in_live_session_and_name', q => q.eq('isSupportedInLiveSession', true).eq('name', exercise)).first() : null;
        if (exercise && !row) throw new Error(`Goal exercise "${exercise}" is not in the catalogue.`);
        const rule = { ...goal.rule, exerciseCatalogId: row?._id ?? null };
        // As a journey's number or a commitment that counts itself; the logs before `now` decide how it stands.
        await placeGoal(ctx, profileId, { ...goal, rule }, now, persona.timeZone);
      }

      for (const { at, status, confidence, key, kind, text, evidence, ...note } of before(persona.notes)) {
        await ctx.db.insert('beliefs', {
          profileId,
          key,
          scope: scopeForKind(kind),
          kind,
          statement: text,
          confidence: confidenceFromScore(confidence ?? (note.source === 'user' ? 0.9 : 0.6)),
          ...(evidence ? { evidenceSummary: evidence } : {}),
          source: note.source,
          ...(note.editedByPerson ? { editedByPerson: true } : {}),
          ...(note.dueOn ? { dueOn: note.dueOn } : {}),
          ...(note.until ? { until: note.until } : {}),
          ...(note.asOf ? { asOf: note.asOf } : {}),
          status,
          createdAt: at,
          updatedAt: at,
        });
      }
      // Questions Reed was working out, written as track_question would have left them.
      for (const { at, key, question, about, explanations } of before(persona.questions ?? [])) {
        await ctx.db.insert('questions', { profileId, key, question, about, status: 'open', openedOn: localIso(at, persona.timeZone), createdAt: at, updatedAt: at });
        for (const [index, { ruledOut, ...item }] of explanations.entries()) {
          await ctx.db.insert('beliefs', {
            profileId,
            key: explanationBeliefKey(key, item.key),
            scope: about,
            kind: about === 'health' ? 'health' : about === 'training' ? 'observation' : 'fact',
            statement: item.text,
            confidence: item.confidence,
            ...(item.evidence ? { evidenceSummary: item.evidence } : {}),
            ...(item.test ? { whatWouldChangeIt: item.test } : {}),
            source: 'inferred',
            asOf: localIso(at, persona.timeZone),
            status: ruledOut ? 'ruled_out' : 'hypothesis',
            ...(ruledOut ? { retiredReason: ruledOut } : {}),
            questionKey: key,
            createdAt: at + index,
            updatedAt: at + index,
          });
        }
      }
      for (const entry of persona.journal.filter(entry => entry.day < today)) {
        const at = Date.parse(`${entry.day}T22:00:00Z`);
        await ctx.db.insert('reedJournalEntries', { profileId, day: entry.day, text: entry.text, sourceThroughAt: at, createdAt: at, updatedAt: at });
      }
      // Reed's picture of them: the latest revision written before the moment.
      const pictures = before(persona.mentalModels).sort((a, b) => a.at - b.at);
      const latest = pictures.at(-1);
      if (latest) await ctx.db.insert('personModels', { profileId, summary: latest.text, sourceRevision: pictures.length, updatedAt: latest.at });
    });
    // The rendered journey Reed reads as the person's training profile.
    await t.mutation(internal.reedJourney.rebuildLatest, { profileId, trigger: 'onboarding_updated' });
  });
  return { persona, now, t, profileId };
}

const built = new Map<string, Promise<PersonaBackend>>();
let queue: Promise<unknown> = Promise.resolve();

/** The persona's backend at a moment. Built once per moment, one at a time (see withClock). */
export function loadPersonaBackend(persona: PersonaSnapshot, now = persona.now): Promise<PersonaBackend> {
  const key = `${persona.key}@${now}`;
  let backend = built.get(key);
  if (!backend) {
    backend = queue.then(() => build(persona, now));
    queue = backend.catch(() => undefined);
    built.set(key, backend);
  }
  return backend;
}
