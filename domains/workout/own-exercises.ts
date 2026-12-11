import { cleanCountUnit, type RecipeKey } from './recipes';

/** How an exercise someone made is logged. The rest of the app reads it through its recipe. */
const kinds = {
  weight: { class: 'strength', label: 'Weight and reps', raw: 'load+reps+rpe', recipeKey: 'standard_load' },
  reps: { class: 'calisthenics', label: 'Reps only', raw: 'reps+rpe', recipeKey: 'bodyweight_reps' },
  hold: { class: 'hold', label: 'Hold', raw: 'duration+rpe', recipeKey: 'hold' },
  time: { class: 'cardio-manual', isCardio: true, label: 'Cardio, time', raw: 'duration+rpe', recipeKey: 'cardio_manual_duration_rpe' },
  distance: { class: 'cardio-manual', isCardio: true, label: 'Cardio, distance', raw: 'distance+time+rpe', recipeKey: 'cardio_manual_distance_time_rpe' },
  count: { class: 'skill', label: 'Something you count', raw: 'count+rpe', recipeKey: 'count' },
  countTime: { class: 'skill', label: 'Count and time', raw: 'count+time+rpe', recipeKey: 'count_time' },
  repsEachSide: { class: 'calisthenics', eachSide: true, label: 'Reps each side', raw: 'reps+rpe', recipeKey: 'unilateral_reps_pair' },
  holdEachSide: { class: 'hold', eachSide: true, label: 'Hold each side', raw: 'duration+rpe', recipeKey: 'unilateral_duration_rpe_pair' },
  weightTime: { class: 'hold', label: 'Weight and time', raw: 'duration+load+rpe', recipeKey: 'weighted_hold' },
  stretch: { class: 'mobility', label: 'Stretch', raw: 'duration+intensity', recipeKey: 'mobility_duration_intensity' },
} satisfies Record<string, { class: string; eachSide?: true; isCardio?: true; label: string; raw: string; recipeKey: RecipeKey }>;

export type OwnExerciseKind = keyof typeof kinds;
const kindOf = (value: OwnExerciseKind): { class: string; eachSide?: true; isCardio?: true; label: string; raw: string; recipeKey: RecipeKey } => kinds[value];

export const ownExerciseKinds = Object.entries(kinds).map(([value, { label }]) => ({
  /** It needs saying what is counted. */
  counts: value === 'count' || value === 'countTime',
  isCardio: kindOf(value as OwnExerciseKind).isCardio ?? false,
  label,
  value: value as OwnExerciseKind,
}));

/** The muscles to choose from, by the names the catalog uses. */
const muscles = {
  pecs: 'Chest',
  lats: 'Lats',
  'upper back': 'Upper back',
  traps: 'Traps',
  'spinal erectors': 'Lower back',
  shoulders: 'Shoulders',
  biceps: 'Biceps',
  triceps: 'Triceps',
  forearms: 'Forearms',
  core: 'Core',
  quads: 'Quads',
  hamstrings: 'Hamstrings',
  glutes: 'Glutes',
  adductors: 'Adductors',
  calves: 'Calves',
} as const;

export type OwnExerciseMuscle = keyof typeof muscles;
export const ownExerciseMuscles = Object.entries(muscles).map(([value, label]) => ({ label, value: value as OwnExerciseMuscle }));

export const OWN_EXERCISE_NAME_MAX = 60;
export const OWN_EXERCISE_HOW_MAX = 600;

/**
 * An exercise someone made, or that Reed made for them: `muscle` is the main one, if any; `unit`
 * what a counted set counts ("laps"); `how` is how to do it, in their words or Reed's.
 */
export type OwnExercise = { exerciseId: string; how?: string; kind: OwnExerciseKind; muscle: OwnExerciseMuscle | null; name: string; unit?: string };

export function cleanExerciseName(name: string) {
  return name.trim().replace(/\s+/g, ' ');
}

/** What is wrong with it, in words for whoever is making it; null when it can be saved. */
export function ownExerciseProblem(exercise: Pick<OwnExercise, 'how' | 'kind' | 'name' | 'unit'>) {
  const name = cleanExerciseName(exercise.name);
  if (!name || name.length > OWN_EXERCISE_NAME_MAX) return `Give the exercise a name of up to ${OWN_EXERCISE_NAME_MAX} characters.`;
  if ((exercise.how ?? '').trim().length > OWN_EXERCISE_HOW_MAX) return `Say how to do it in up to ${OWN_EXERCISE_HOW_MAX} characters.`;
  if (ownExerciseKinds.find(({ value }) => value === exercise.kind)?.counts && !cleanCountUnit(exercise.unit)) return 'Say what is counted in a word or two, like "laps" or "attempts".';
  return null;
}

/** The catalog row of an exercise someone made. */
export function ownExerciseRow({ exerciseId, how, kind, muscle, name, unit }: OwnExercise) {
  const { class: exerciseClass, eachSide = false, isCardio = false, raw, recipeKey } = kindOf(kind);
  const mainMuscleGroups: string[] = isCardio ? ['cardiorespiratory system'] : muscle ? [muscle] : [];
  const countUnit = recipeKey === 'count' || recipeKey === 'count_time' ? cleanCountUnit(unit) ?? undefined : undefined;
  return {
    aliases: [] as string[],
    // Its own family: nothing else counts as the same exercise.
    canonicalFamily: exerciseId,
    contextTags: [] as string[],
    countUnit,
    equipment: [] as string[],
    exerciseClass,
    exerciseId,
    instructions: how?.trim() || undefined,
    isCardio,
    isHold: exerciseClass === 'hold',
    isSupportedInLiveSession: true,
    jointsEmphasized: [] as string[],
    laterality: eachSide ? 'unilateral' : 'bilateral',
    mainMuscleGroups,
    movementPatterns: [] as string[],
    name: cleanExerciseName(name),
    primaryModality: isCardio ? 'cardio' : 'strength',
    rawMetricRecipe: raw,
    recipeKey,
    searchText: [cleanExerciseName(name), ...mainMuscleGroups].join(' ').toLowerCase(),
    secondaryMuscleGroups: [] as string[],
    skillTags: [] as string[],
    supportsLiveTracking: false,
    usesBodyweight: kind === 'reps' || kind === 'hold' || kind === 'repsEachSide' || kind === 'holdEachSide',
  };
}

/** How its sets are logged, as one thing: two exercises with the same answer can be compared. */
export function loggedAs({ kind, unit }: Pick<OwnExercise, 'kind' | 'unit'>) {
  return `${kindOf(kind).recipeKey}:${(ownExerciseKinds.find(({ value }) => value === kind)?.counts && cleanCountUnit(unit)) || ''}`;
}

/** What someone chose when they made it, for changing it. */
export function readOwnExercise(row: { countUnit?: string; exerciseId: string; instructions?: string; mainMuscleGroups: string[]; name: string; recipeKey: RecipeKey | null }): OwnExercise {
  const kind = ownExerciseKinds.find(({ value }) => kinds[value].recipeKey === row.recipeKey)?.value ?? 'weight';
  const muscle = row.mainMuscleGroups.find((group): group is OwnExerciseMuscle => group in muscles) ?? null;
  return { exerciseId: row.exerciseId, how: row.instructions, kind, muscle, name: row.name, unit: row.countUnit };
}
