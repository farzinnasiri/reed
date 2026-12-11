import type { Doc } from '../../convex/_generated/dataModel';
import { normalizeExerciseFocusAreas, normalizeExerciseTargetAreas, resolveExerciseFocusAreas } from './exercise-focus';
import { normalizeExerciseModifierCapabilities, resolveExerciseModifierCapabilities } from './modifier-capabilities';
import { resolveCatalogRecipeKey } from './recipes';

type CatalogRow = Omit<Doc<'exerciseCatalog'>, '_creationTime' | '_id' | 'updatedAt'>;

/** A catalog row as the exercise picker needs it. Null when it can't be logged. */
export function pickerExercise(row: CatalogRow, imageUrl: string | null) {
  const recipeKey = resolveCatalogRecipeKey(row);
  if (!recipeKey) return null;
  return {
    aliases: row.aliases,
    canonicalFamily: row.canonicalFamily,
    countUnit: row.countUnit,
    equipment: row.equipment,
    exerciseClass: row.exerciseClass,
    exerciseId: row.exerciseId,
    imageUrl,
    instructions: row.instructions,
    isOwn: row.ownerId !== undefined,
    mainMuscleGroups: row.mainMuscleGroups,
    modifierCapabilities: normalizeExerciseModifierCapabilities(
      row.modifierCapabilities ?? resolveExerciseModifierCapabilities({
        canonicalFamily: row.canonicalFamily,
        equipment: row.equipment,
        exerciseId: row.exerciseId,
        name: row.name,
        recipeKey,
      }),
    ),
    name: row.name,
    ...resolveStoredFocusAreas(row),
    recipeKey,
    secondaryMuscleGroups: row.secondaryMuscleGroups,
    tags: [...row.movementPatterns, ...row.contextTags, ...row.skillTags, ...(row.discoveryTags ?? [])],
  };
}

export function resolveStoredFocusAreas(exercise: CatalogRow) {
  const primaryFocusAreas = normalizeExerciseFocusAreas(exercise.primaryFocusAreas);
  const secondaryFocusAreas = normalizeExerciseFocusAreas(exercise.secondaryFocusAreas);
  const primaryTargetAreas = normalizeExerciseTargetAreas(exercise.primaryTargetAreas);
  const secondaryTargetAreas = normalizeExerciseTargetAreas(exercise.secondaryTargetAreas);

  if (primaryFocusAreas.length > 0 && exercise.primaryTargetAreas !== undefined) {
    return { primaryFocusAreas, primaryTargetAreas, secondaryFocusAreas, secondaryTargetAreas };
  }

  const derived = resolveExerciseFocusAreas(exercise);
  return {
    primaryFocusAreas: primaryFocusAreas.length > 0 ? primaryFocusAreas : derived.primaryFocusAreas,
    primaryTargetAreas: exercise.primaryTargetAreas === undefined ? derived.primaryTargetAreas : primaryTargetAreas,
    secondaryFocusAreas: exercise.secondaryFocusAreas === undefined ? derived.secondaryFocusAreas : secondaryFocusAreas,
    secondaryTargetAreas: exercise.secondaryTargetAreas === undefined ? derived.secondaryTargetAreas : secondaryTargetAreas,
  };
}
