import type { RecipeKey } from './recipes';

/** How a person's own exercise is logged. */
const kinds = {
  weight: { class: 'strength', isCardio: false, isHold: false, label: 'Weight and reps', raw: 'load+reps+rpe', recipeKey: 'standard_load' },
  reps: { class: 'calisthenics', isCardio: false, isHold: false, label: 'Reps only', raw: 'reps+rpe', recipeKey: 'bodyweight_reps' },
  hold: { class: 'hold', isCardio: false, isHold: true, label: 'Hold', raw: 'duration+rpe', recipeKey: 'hold' },
  time: { class: 'cardio-manual', isCardio: true, isHold: false, label: 'Cardio, time', raw: 'duration+rpe', recipeKey: 'cardio_manual_duration_rpe' },
  distance: { class: 'cardio-manual', isCardio: true, isHold: false, label: 'Cardio, distance', raw: 'distance+time+rpe', recipeKey: 'cardio_manual_distance_time_rpe' },
} satisfies Record<string, { class: string; isCardio: boolean; isHold: boolean; label: string; raw: string; recipeKey: RecipeKey }>;

export type OwnExerciseKind = keyof typeof kinds;
export const ownExerciseKinds = Object.entries(kinds).map(([value, { isCardio, label }]) => ({ isCardio, label, value: value as OwnExerciseKind }));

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

/** `muscle` is null when the kind is cardio. */
export type OwnExercise = { exerciseId: string; kind: OwnExerciseKind; muscle: OwnExerciseMuscle | null; name: string };

export function cleanExerciseName(name: string) {
  return name.trim().replace(/\s+/g, ' ');
}

/** The catalog row of an exercise someone made. */
export function ownExerciseRow({ exerciseId, kind, muscle, name }: OwnExercise) {
  const { class: exerciseClass, isCardio, isHold, raw, recipeKey } = kinds[kind];
  const mainMuscleGroups: string[] = isCardio ? ['cardiorespiratory system'] : muscle ? [muscle] : [];
  return {
    aliases: [] as string[],
    // Its own family: nothing else counts as the same exercise.
    canonicalFamily: exerciseId,
    contextTags: [] as string[],
    equipment: [] as string[],
    exerciseClass,
    exerciseId,
    isCardio,
    isHold,
    isSupportedInLiveSession: true,
    jointsEmphasized: [] as string[],
    laterality: 'bilateral',
    mainMuscleGroups,
    movementPatterns: [] as string[],
    name: cleanExerciseName(name),
    primaryModality: isCardio ? 'cardio' : 'strength',
    rawMetricRecipe: raw,
    recipeKey: recipeKey as RecipeKey,
    searchText: [cleanExerciseName(name), ...mainMuscleGroups].join(' ').toLowerCase(),
    secondaryMuscleGroups: [] as string[],
    skillTags: [] as string[],
    supportsLiveTracking: false,
    usesBodyweight: kind === 'reps' || kind === 'hold',
  };
}

/** What someone chose when they made it, for changing it. */
export function readOwnExercise(row: { exerciseId: string; mainMuscleGroups: string[]; name: string; recipeKey: RecipeKey }): OwnExercise {
  const kind = ownExerciseKinds.find(({ value }) => kinds[value].recipeKey === row.recipeKey)?.value ?? 'weight';
  const muscle = row.mainMuscleGroups.find((group): group is OwnExerciseMuscle => group in muscles) ?? null;
  return { exerciseId: row.exerciseId, kind, muscle, name: row.name };
}
