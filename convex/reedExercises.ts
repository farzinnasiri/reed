import { ConvexError, v } from 'convex/values';
import { internalQuery, type QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { PAIN_LABELS, regionLabel } from '../domains/profile/onboarding';
import { loggedAs, ownExerciseProblem, ownExerciseRow, readOwnExercise, type OwnExercise } from '../domains/workout/own-exercises';
import { getRecipeFieldDefinitions, getRecipeInitialMetrics, resolveCatalogRecipeKey, summarizeMetrics, validateRecipeMetrics, type RecipeKey } from '../domains/workout/recipes';
import type { Prescription } from '../reed-engine/proposals';
import { normalizeTimeZone } from './localCalendar';
import { loadProfileTimeZone } from './profileTimeZone';
import { canUseExercise } from './reedTrainingContext';
import { exerciseNamed, findOwnExercise } from './workout/ownExercises';
import { ownExerciseValidator } from './workout/validators';

// The exercises Reed prescribes: everyone's, the person's own, and the ones he makes when
// neither has it. What goes wrong is said in words Reed can act on.

type ExerciseRow = Pick<Doc<'exerciseCatalog'>, 'countUnit' | 'equipment' | 'instructions' | 'jointsEmphasized' | 'mainMuscleGroups' | 'movementPatterns' | 'name'>;
type Target = Doc<'plannedSessions'>['exercises'][number]['targets'][number];
/** `id` is null for one Reed made in this turn, which is saved with his reply. */
type Plannable = { id: Id<'exerciseCatalog'> | null; recipeKey: RecipeKey; row: ExerciseRow };

const LOGS_READ = 60;

/** An exercise this person can plan with. `drafts` are the ones Reed made in this turn. */
export async function findPlannable(ctx: QueryCtx, profileId: Id<'profiles'>, ref: string, drafts: readonly OwnExercise[] = []): Promise<Plannable> {
  const draft = drafts.find(({ exerciseId }) => exerciseId === ref);
  if (draft) {
    const row = ownExerciseRow(draft);
    return { id: (await findOwnExercise(ctx, profileId, ref))?._id ?? null, recipeKey: row.recipeKey, row };
  }
  const id = ctx.db.normalizeId('exerciseCatalog', ref);
  const row = id ? await ctx.db.get(id) : await ctx.db.query('exerciseCatalog').withIndex('by_exercise_id', q => q.eq('exerciseId', ref)).first();
  const recipeKey = row?.isSupportedInLiveSession && canUseExercise(row, profileId) ? resolveCatalogRecipeKey(row) : null;
  if (!row || !recipeKey) throw new ConvexError(`There is no exercise "${ref}". Use an id from planning_options or search_exercises, or make it with make_exercise.`);
  return { id: row._id, recipeKey, row };
}

/** What Reed asked for, as sets to aim for: last time's numbers, or the usual ones, with his on top. */
export async function prescribe(ctx: QueryCtx, profileId: Id<'profiles'>, entry: Prescription, drafts: readonly OwnExercise[] = []) {
  const { id, recipeKey, row } = await findPlannable(ctx, profileId, entry.exerciseId, drafts);
  const asked = entry.targets ?? [];
  if (asked.length > 1 && asked.length !== entry.sets) throw new ConvexError(`${row.name} has ${entry.sets} sets but ${asked.length} targets. Give one target for every set, or one per set.`);
  const logs = id ? (await logsOf(ctx, profileId, id)).filter(log => log.recipeKey === recipeKey && !log.warmup) : [];
  const usual = getRecipeInitialMetrics(recipeKey, logs[0]?.metrics, row.countUnit);
  const targets = Array.from({ length: entry.sets }, (_, index): Target => {
    const own = asked[asked.length === 1 ? 0 : index] ?? {};
    const unknown = Object.keys(own).filter(key => !(key in usual));
    if (unknown.length) throw new ConvexError(`${row.name} is logged as ${whatItLogs(recipeKey, row)}, so it has no ${unknown.join(' or ')}.`);
    return { metrics: checkedMetrics(recipeKey, { ...usual, ...own }, row), restSeconds: entry.restSeconds };
  });
  for (const key of ['load', 'addedLoad', 'leftLoad', 'rightLoad']) {
    const heaviest = Math.max(0, ...logs.map(log => log.metrics[key] ?? 0));
    const limit = Math.max(heaviest * 1.2, heaviest + 5);
    if (heaviest > 0 && targets.some(({ metrics }) => (metrics[key] ?? 0) > limit)) {
      throw new ConvexError(`The heaviest they have logged on ${row.name} is ${heaviest} kg: plan at most ${Math.floor(limit)} kg.`);
    }
  }
  return { exerciseCatalogId: id, name: row.name, note: entry.note || undefined, targets };
}

export function checkedMetrics(recipeKey: RecipeKey, metrics: Record<string, number>, row: Pick<ExerciseRow, 'countUnit' | 'name'>) {
  try {
    return validateRecipeMetrics(recipeKey, metrics, row.countUnit);
  } catch (error) {
    throw new ConvexError(`${row.name}: ${error instanceof Error ? error.message : 'those targets are not valid.'}`);
  }
}

/** What went wrong, for Reed. Anything but a ConvexError is ours to fix, so it is thrown on. */
export function problemOf(error: unknown) {
  if (error instanceof ConvexError) return String(error.data);
  throw error;
}

/** Exercises as Reed reads them: what each logs, how it went last, and whether it touches something that hurts. */
export async function describeExercises(ctx: QueryCtx, profileId: Id<'profiles'>, rows: readonly Doc<'exerciseCatalog'>[]) {
  const training = await ctx.db.query('trainingProfiles').withIndex('by_profile_id', q => q.eq('profileId', profileId)).unique();
  const hurting = training?.onboarding?.discomfort ?? [];
  const zone = normalizeTimeZone(await loadProfileTimeZone(ctx, profileId));
  const localDay = new Intl.DateTimeFormat('en-CA', { day: '2-digit', month: '2-digit', timeZone: zone, year: 'numeric' });
  const described = await Promise.all(rows.map(async row => {
    const recipeKey = row.isSupportedInLiveSession ? resolveCatalogRecipeKey(row) : null;
    if (!recipeKey || !canUseExercise(row, profileId)) return [];
    const last = (await logsOf(ctx, profileId, row._id, 5)).find(log => log.recipeKey === recipeKey && !log.warmup);
    const caution = cautionFor(row, hurting);
    return [{
      exerciseId: row.ownerId ? row.exerciseId : row._id,
      name: row.name,
      logs: whatItLogs(recipeKey, row),
      ...(last ? { last: `${localDay.format(last.loggedAt)}: ${summarizeMetrics(recipeKey, last.metrics)}` } : {}),
      ...(row.mainMuscleGroups.length ? { muscles: row.mainMuscleGroups } : {}),
      ...(row.equipment.length ? { equipment: row.equipment } : {}),
      ...(row.ownerId ? { theirOwn: true } : {}),
      ...(row.instructions ? { how: row.instructions } : {}),
      ...(caution ? { caution } : {}),
    }];
  }));
  return described.flat();
}

/** "laps, rpe (5-10)": the numbers a set of it records. */
function whatItLogs(recipeKey: RecipeKey, { countUnit }: Pick<ExerciseRow, 'countUnit'>) {
  return getRecipeFieldDefinitions(recipeKey, countUnit)
    .map(({ key, max, min, unit }) => key === 'rpe' || key === 'intensity' ? `${key} (${min}-${max})` : unit ? `${key} (${unit})` : key)
    .join(', ');
}

function logsOf(ctx: QueryCtx, profileId: Id<'profiles'>, exerciseCatalogId: Id<'exerciseCatalog'>, limit = LOGS_READ) {
  return ctx.db
    .query('activityLogs')
    .withIndex('by_profile_id_and_exercise_catalog_id_and_logged_at', q => q.eq('profileId', profileId).eq('exerciseCatalogId', exerciseCatalogId))
    .order('desc')
    .take(limit);
}

/** The words an exercise's joints, muscles and movements use for each place someone can say it hurts. */
const WORDS_FOR_REGION: Record<string, string[]> = {
  abdomen: ['abdom', 'core'], ankle: ['ankle'], back_knee: ['knee'], back_thigh: ['hamstring', 'hip'], biceps: ['bicep', 'elbow'],
  calf: ['calf', 'calves', 'gastrocnemius', 'soleus', 'ankle'], chest: ['chest', 'pec'], elbow: ['elbow'], foot: ['foot', 'feet'],
  forearm: ['forearm', 'grip'], front_thigh: ['quad', 'knee'], glute: ['glute', 'hip'], groin: ['adductor', 'hip'], hand: ['hand', 'grip'],
  heel: ['ankle', 'foot', 'feet'], hip: ['hip'], inner_thigh: ['adductor', 'hip'], knee: ['knee'], lower_back: ['spin', 'back', 'lumbar'],
  neck: ['neck', 'cervical'], shin: ['tibialis', 'ankle'], shoulder: ['shoulder'], triceps: ['tricep', 'elbow'],
  upper_back: ['back', 'trap', 'rhomboid'], wrist: ['wrist'],
};

/** Reed decides what to do about it: the drill their physio gave them is for the part that hurts. */
function cautionFor(row: ExerciseRow, hurting: readonly { intensity: number; regionId: string }[]) {
  const tags = [...row.jointsEmphasized, ...row.mainMuscleGroups, ...row.movementPatterns].join(' ').toLowerCase();
  const places = hurting
    .filter(({ regionId }) => (WORDS_FOR_REGION[regionId.replace(/^(left|right)_/, '')] ?? []).some(word => tags.includes(word)))
    .map(({ intensity, regionId }) => `${regionLabel.get(regionId) ?? regionId} (${PAIN_LABELS[intensity]?.toLowerCase() ?? 'some'})`);
  return places.length ? `They said this hurts: ${places.join(', ')}.` : null;
}

/** Whether Reed can make, or change, this exercise. One they already have is named instead: a second would split its history. */
export const checkExercise = internalQuery({
  args: { profileId: v.id('profiles'), exercise: ownExerciseValidator },
  returns: v.union(v.object({ ok: v.literal(true), summary: v.string() }), v.object({ ok: v.literal(false), error: v.string() })),
  handler: async (ctx, { profileId, exercise }) => {
    const refuse = (error: string) => ({ ok: false as const, error });
    const problem = ownExerciseProblem(exercise);
    if (problem) return refuse(problem);
    const same = await exerciseNamed(ctx, profileId, exercise.name);
    if (same && same.exerciseId !== exercise.exerciseId) {
      const [described] = await describeExercises(ctx, profileId, [same]);
      if (described) return refuse(`"${same.name}" already exists: id ${described.exerciseId}, logged as ${described.logs}. Use that one, or give this one a name that says how it differs.`);
    }
    const existing = await ctx.db.query('exerciseCatalog').withIndex('by_exercise_id', q => q.eq('exerciseId', exercise.exerciseId)).first();
    if (existing && existing.ownerId !== profileId) return refuse('Only exercises made for them can be changed.');
    if (existing && loggedAs(readOwnExercise(existing)) !== loggedAs(exercise)) return refuse(`How an exercise is logged cannot change: ${existing.name} stays as it is. Make a new one instead.`);
    const row = ownExerciseRow(exercise);
    return { ok: true as const, summary: `${row.name}, logged as ${whatItLogs(row.recipeKey, row)}` };
  },
});
