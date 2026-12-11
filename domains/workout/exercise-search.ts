import { COMMON_EXERCISE_IDS } from './common-exercises';
import {
  exerciseFocusAreaLabels,
  exerciseFocusAreas,
  exerciseTargetAreaLabels,
  exerciseTargetAreaParents,
  exerciseTargetAreas,
  type ExerciseFocusArea,
  type ExerciseTargetArea,
} from './exercise-focus';

/** What finding an exercise needs to know about it. */
export type SearchableExercise = {
  aliases: string[];
  canonicalFamily: string;
  equipment: string[];
  exerciseClass: string;
  exerciseId: string;
  mainMuscleGroups: string[];
  name: string;
  primaryFocusAreas: ExerciseFocusArea[];
  primaryTargetAreas: ExerciseTargetArea[];
  secondaryFocusAreas: ExerciseFocusArea[];
  secondaryMuscleGroups: string[];
  secondaryTargetAreas: ExerciseTargetArea[];
  /** Movement patterns, contexts and skills. */
  tags: string[];
};

export type ExerciseFilters = { equipment?: string[]; focusAreas?: string[]; query?: string; targetAreas?: string[] };

/** The exercises that match, best first. */
export function searchExercises<Exercise extends SearchableExercise>(exercises: Exercise[], filters: ExerciseFilters): Exercise[] {
  const queryText = normalizeExerciseSearchQuery(filters.query ?? '');
  const query = createSearchQuery(queryText);
  const byArea = query !== null && (getTargetAreaQuery(query) !== null || getFocusAreaQuery(query) !== null);
  const tokens = query ? tokenMatcher(query.tokens) : null;
  return exercises
    .filter(exercise => matchesBodyArea(exercise, filters) && matchesAny(exercise.equipment, filters.equipment))
    .flatMap(exercise => {
      const rank = query && tokens ? getQueryMatchRank(exercise, query, tokens) : 0;
      return rank === null ? [] : [{ exercise, rank }];
    })
    .sort((left, right) => left.rank - right.rank
      // Among equal matches the plainest name is the common exercise: Pull-Up before Archer Pull-Up.
      || (query && !byArea ? left.exercise.name.length - right.exercise.name.length : 0)
      || left.exercise.name.localeCompare(right.exercise.name))
    .map(({ exercise }) => exercise);
}

/** What the exercises can be filtered by. */
export function exerciseFilterOptions(exercises: SearchableExercise[]) {
  const focusAreas = new Set(exercises.flatMap(exercise => exercise.primaryFocusAreas));
  const targetAreas = new Set(exercises.flatMap(exercise => exercise.primaryTargetAreas));
  return {
    equipment: [...new Set(exercises.flatMap(exercise => exercise.equipment))].sort((left, right) => left.localeCompare(right)),
    focusAreas: exerciseFocusAreas.filter(area => focusAreas.has(area)).map(area => ({ label: exerciseFocusAreaLabels[area], value: area as string })),
    targetAreas: exerciseTargetAreas.filter(area => targetAreas.has(area)).map(area => ({
      label: exerciseTargetAreaLabels[area],
      parentFocusAreas: exerciseTargetAreaParents[area] as string[],
      value: area as string,
    })),
  };
}

function matchesAny(values: string[], wanted: string[] | undefined) {
  return !wanted?.length || values.some(value => wanted.includes(value));
}

function matchesBodyArea(exercise: SearchableExercise, { focusAreas, targetAreas }: ExerciseFilters) {
  if (!focusAreas?.length && !targetAreas?.length) return true;
  return exercise.primaryFocusAreas.some(area => focusAreas?.includes(area))
    || exercise.primaryTargetAreas.some(area => targetAreas?.includes(area));
}

function getQueryMatchRank(exercise: SearchableExercise, query: SearchQuery, tokens: TokenMatcher): number | null {
  const rank = getTextMatchRank(exercise, query, tokens);
  // Only an exact name beats a common lift whose name or muscle matches.
  return rank !== null && rank > 0 && rank <= 4 && COMMON_EXERCISE_IDS.has(exercise.exerciseId) ? 0.5 : rank;
}

function getTextMatchRank(exercise: SearchableExercise, query: SearchQuery, tokens: TokenMatcher): number | null {
  const targetArea = getTargetAreaQuery(query);
  if (targetArea) return exercise.primaryTargetAreas.includes(targetArea) ? 2 : null;
  const focusArea = getFocusAreaQuery(query);
  if (focusArea) return exercise.primaryFocusAreas.includes(focusArea) ? 2 : null;

  const { all, main, metadata, name } = searchTerms(exercise);
  if (hasMatch(name, query, 'exact')) return 0;
  if (hasMatch(main, query, 'exact')) return hasMatch(name, query, 'includes') ? 1 : 1.5;
  if (hasMatch(main, query, 'startsWith')) return 1.7;
  if (hasMatch(main, query, 'includes')) return 2;
  if (tokens(name.tokens)) return 3;
  // Lower is better. A token in the name, alias, or family outranks an exact metadata hit.
  if (tokens(main.tokens)) return 4;
  if (hasMatch(metadata, query, 'exact')) return 5;
  if (hasMatch(metadata, query, 'startsWith')) return 6;
  if (tokens([...main.tokens, ...metadata.tokens])) return 7;
  return tokens(all.tokens) ? 8 : null;
}

type Terms = { tokens: string[]; values: { compact: string; compactSingular: string; normalized: string }[] };

// Normalizing a thousand exercises takes longer than searching them, so it is done once for each.
const prepared = new WeakMap<SearchableExercise, { all: Terms; main: Terms; metadata: Terms; name: Terms }>();

function searchTerms(exercise: SearchableExercise) {
  const known = prepared.get(exercise);
  if (known) return known;
  const main = [exercise.name, ...exercise.aliases, exercise.exerciseId, exercise.canonicalFamily];
  const metadata = [
    exercise.exerciseClass,
    ...exercise.primaryFocusAreas.flatMap(area => [area, exerciseFocusAreaLabels[area]]),
    ...exercise.primaryTargetAreas.flatMap(area => [area, exerciseTargetAreaLabels[area]]),
    ...exercise.mainMuscleGroups,
    ...exercise.equipment,
    ...exercise.tags,
  ];
  const secondary = [
    ...exercise.secondaryMuscleGroups,
    ...exercise.secondaryFocusAreas.map(area => exerciseFocusAreaLabels[area]),
    ...exercise.secondaryTargetAreas.map(area => exerciseTargetAreaLabels[area]),
  ];
  const terms = {
    all: termsOf([...main, ...metadata, ...secondary]),
    main: termsOf(main),
    metadata: termsOf(metadata),
    name: termsOf([exercise.name]),
  };
  prepared.set(exercise, terms);
  return terms;
}

function termsOf(values: string[]): Terms {
  return {
    tokens: [...new Set(values.flatMap(value => normalizeExerciseSearchQuery(value).split(' ').filter(Boolean)))],
    values: values.flatMap(value => {
      const normalized = normalizeSearchValue(value);
      if (!normalized) return [];
      const compact = compactSearchValue(normalized);
      return [{ compact, compactSingular: singularizeCompactSearchValue(compact), normalized }];
    }),
  };
}

function hasMatch(terms: Terms, query: SearchQuery, mode: SearchMatchMode) {
  return terms.values.some(({ compact, compactSingular, normalized }) =>
    matchesSearchValue(normalized, query.normalized, mode)
      || matchesSearchValue(compact, query.compact, mode)
      || matchesSearchValue(compact, query.compactSingular, mode)
      || matchesSearchValue(compactSingular, query.compact, mode)
      || matchesSearchValue(compactSingular, query.compactSingular, mode));
}

function matchesSearchValue(value: string, query: string, mode: SearchMatchMode) {
  if (!query) return false;
  return mode === 'exact' ? value === query : mode === 'startsWith' ? value.startsWith(query) : value.includes(query);
}

type TokenMatcher = (valueTokens: string[]) => boolean;

/**
 * Whether every word of the query is among an exercise's words, in any order, whole, begun or
 * misspelled. The same words come back on exercise after exercise, so each is compared once.
 */
function tokenMatcher(queryTokens: string[]): TokenMatcher {
  const compared = queryTokens.map(() => new Map<string, boolean>());
  return valueTokens => queryTokens.every((queryToken, index) => valueTokens.some(valueToken => {
    const known = compared[index].get(valueToken);
    if (known !== undefined) return known;
    const matches = valueToken === queryToken
      || (queryToken.length >= 2 && valueToken.startsWith(queryToken))
      || (queryToken.length >= 5 && isWithinSearchTypoDistance(queryToken, valueToken));
    compared[index].set(valueToken, matches);
    return matches;
  }));
}

function getFocusAreaQuery(query: SearchQuery): ExerciseFocusArea | null {
  const normalized = query.normalized;

  if (['ab', 'abs', 'core', 'abdominal', 'abdominals', 'abs core'].includes(normalized)) return 'abs-core';
  if (['arm', 'arms'].includes(normalized)) return 'arms';
  if (['back'].includes(normalized)) return 'back';
  if (['cardio', 'conditioning'].includes(normalized)) return 'cardio';
  if (['chest'].includes(normalized)) return 'chest';
  if (['full body', 'fullbody', 'full-body'].includes(normalized)) return 'full-body';
  if (['grip'].includes(normalized)) return 'grip';
  if (['leg', 'legs', 'lower body', 'lower-body'].includes(normalized)) return 'legs';
  if (['mobility'].includes(normalized)) return 'mobility';
  if (['shoulder', 'shoulders'].includes(normalized)) return 'shoulders';

  return null;
}

function getTargetAreaQuery(query: SearchQuery): ExerciseTargetArea | null {
  const normalized = query.normalized;

  if (['ab', 'abs', 'abdominal', 'abdominals'].includes(normalized)) return 'abs';
  if (['adductor', 'adductors', 'inner thigh', 'inner thighs'].includes(normalized)) return 'adductors';
  if (['bicep', 'biceps'].includes(normalized)) return 'biceps';
  if (['calf', 'calves'].includes(normalized)) return 'calves';
  if (['pec', 'pecs'].includes(normalized)) return 'chest';
  if (['core stability', 'stability'].includes(normalized)) return 'core-stability';
  if (['forearm', 'forearms', 'wrist', 'wrists'].includes(normalized)) return 'forearms-wrists';
  if (['front delt', 'front delts', 'front shoulder'].includes(normalized)) return 'front-delts';
  if (['hamstring', 'hamstrings'].includes(normalized)) return 'hamstrings';
  if (['lat', 'lats'].includes(normalized)) return 'lats';
  if (['lower back', 'spinal erectors', 'erectors'].includes(normalized)) return 'lower-back';
  if (['neck'].includes(normalized)) return 'neck';
  if (['oblique', 'obliques'].includes(normalized)) return 'obliques';
  if (['quad', 'quads', 'quadriceps'].includes(normalized)) return 'quads';
  if (['rear delt', 'rear delts', 'rear shoulder'].includes(normalized)) return 'rear-delts';
  if (['side delt', 'side delts', 'lateral delt', 'lateral delts'].includes(normalized)) return 'side-delts';
  if (['trap', 'traps', 'trapezius'].includes(normalized)) return 'traps';
  if (['tricep', 'triceps'].includes(normalized)) return 'triceps';
  if (['upper back', 'mid back'].includes(normalized)) return 'upper-back';

  return null;
}

type SearchQuery = {
  compact: string;
  compactSingular: string;
  normalized: string;
  tokens: string[];
};

type SearchMatchMode = 'exact' | 'startsWith' | 'includes';

function createSearchQuery(value: string): SearchQuery | null {
  const normalized = normalizeSearchValue(value);

  if (!normalized) {
    return null;
  }

  const compact = compactSearchValue(normalized);
  return {
    compact,
    compactSingular: singularizeCompactSearchValue(compact),
    normalized,
    tokens: normalized.split(' '),
  };
}

function isWithinSearchTypoDistance(query: string, value: string) {
  if (query.length < 3 || value.length < 3) {
    return query === value;
  }

  const maxDistance = query.length >= 8 && value.length >= 8 ? 2 : 1;
  return getBoundedDamerauLevenshteinDistance(query, value, maxDistance) <= maxDistance;
}

function getBoundedDamerauLevenshteinDistance(left: string, right: string, maxDistance: number) {
  if (Math.abs(left.length - right.length) > maxDistance) {
    return maxDistance + 1;
  }

  const previousPreviousRow = new Array(right.length + 1).fill(0);
  let previousRow = Array.from({ length: right.length + 1 }, (_, index) => index);

  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    const currentRow = new Array(right.length + 1).fill(0);
    currentRow[0] = leftIndex;
    let bestInRow = currentRow[0];

    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      const substitutionCost = left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1;
      currentRow[rightIndex] = Math.min(
        previousRow[rightIndex] + 1,
        currentRow[rightIndex - 1] + 1,
        previousRow[rightIndex - 1] + substitutionCost,
      );

      if (
        leftIndex > 1
        && rightIndex > 1
        && left[leftIndex - 1] === right[rightIndex - 2]
        && left[leftIndex - 2] === right[rightIndex - 1]
      ) {
        currentRow[rightIndex] = Math.min(currentRow[rightIndex], previousPreviousRow[rightIndex - 2] + 1);
      }

      bestInRow = Math.min(bestInRow, currentRow[rightIndex]);
    }

    if (bestInRow > maxDistance) {
      return maxDistance + 1;
    }

    previousPreviousRow.splice(0, previousPreviousRow.length, ...previousRow);
    previousRow = currentRow;
  }

  return previousRow[right.length];
}

function normalizeSearchValue(value: string) {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

// Normalize the query before both candidate retrieval and ranking. These are common gym
// abbreviations and anatomy aliases, not aliases for individual exercise variants.
const searchTermAliases: Record<string, string> = {
  db: 'dumbbell', dbs: 'dumbbell', dumbbells: 'dumbbell',
  bb: 'barbell', barbells: 'barbell',
  kb: 'kettlebell', kbs: 'kettlebell', kettlebells: 'kettlebell',
  bicep: 'biceps', tricep: 'triceps',
  pec: 'chest', pecs: 'chest', pectoral: 'chest', pectorals: 'chest',
  quad: 'quads', quadriceps: 'quads', hamstring: 'hamstrings',
  calf: 'calves', lat: 'lats', delt: 'delts',
  pushup: 'push up', pushups: 'push up',
  pullup: 'pull up', pullups: 'pull up',
  chinup: 'chin up', chinups: 'chin up',
  situp: 'sit up', situps: 'sit up',
};

function normalizeExerciseSearchQuery(value: string) {
  return normalizeSearchValue(value).split(' ')
    .map(token => searchTermAliases[token] ?? singularizeSearchTerm(token))
    .join(' ');
}

const pluralSearchTerms = new Set(Object.values(searchTermAliases));

/** "squats" and "curls" find Squat and Curl. The search index has no stemming, so a plural would find nothing. */
function singularizeSearchTerm(token: string) {
  if (token.length < 4 || pluralSearchTerms.has(token) || /(?:ss|us|is)$/.test(token)) return token;
  if (token.endsWith('ies')) return `${token.slice(0, -3)}y`;
  if (/(?:ss|sh|ch|x)es$/.test(token)) return token.slice(0, -2);
  return token.endsWith('s') ? token.slice(0, -1) : token;
}

function compactSearchValue(value: string) {
  return value.replace(/\s+/g, '');
}

function singularizeCompactSearchValue(value: string) {
  if (value.endsWith('ss')) {
    return value;
  }

  if (value.endsWith('ies') && value.length > 4) {
    return `${value.slice(0, -3)}y`;
  }

  if (value.endsWith('es') && value.length > 4) {
    return value.slice(0, -2);
  }

  if (value.endsWith('s') && value.length > 3) {
    return value.slice(0, -1);
  }

  return value;
}
