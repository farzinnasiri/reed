import {
  getCompletedRepCount,
  getRangeOfMotionWorkMultiplier,
  type ModifierAwareCalculationContext,
} from './modifier-aware-calculations';

const supportedRecipeKeys = [
  'standard_load',
  'bodyweight_reps',
  'assist_bodyweight',
  'added_bodyweight',
  'hold',
  'weighted_hold',
  'mobility_duration_intensity',
  'unilateral_load_pair',
  'unilateral_reps_pair',
  'unilateral_duration_rpe_pair',
  'unilateral_duration_distance_load_pair',
  'cardio_manual_duration_rpe',
  'cardio_manual_distance_time_rpe',
  'cardio_live_duration_distance',
  'cardio_live_duration_distance_pace',
  'cardio_live_duration_distance_load',
  'cardio_live_duration_floors',
  'count',
  'count_time',
] as const;

export type RecipeKey = (typeof supportedRecipeKeys)[number];
export type LiveCardioRecipeKey =
  | 'cardio_live_duration_distance'
  | 'cardio_live_duration_distance_pace'
  | 'cardio_live_duration_distance_load'
  | 'cardio_live_duration_floors';

type RecipeLayoutKind = 'standard' | 'unilateral_pair' | 'cardio_manual' | 'cardio_live';
type RecipeProcessKind = 'none' | 'rest_after_log' | 'live_cardio';
type RecipeFieldGroup = 'left' | 'right' | 'shared';
type ComparisonKind = 'count' | 'distance' | 'duration' | 'floors' | 'load' | 'reps' | 'volume';

export type RecipeFieldDefinition = {
  adjustInLiveTracking?: boolean;
  defaultValue: number;
  group?: RecipeFieldGroup;
  kind?: 'duration';
  key: string;
  label: string;
  max?: number;
  min?: number;
  pickerMax: number;
  pickerMin: number;
  /** Coarser wheel than `step`, for values usually typed. */
  pickerStep?: number;
  step: number;
  unit?: string;
};

export function isDurationField(field: RecipeFieldDefinition) {
  return field.kind === 'duration';
}

type RecipeMappingInput = {
  exerciseClass: string;
  isCardio: boolean;
  isHold: boolean;
  laterality?: string;
  rawMetricRecipe: string;
  supportsLiveTracking: boolean;
};

// Wide enough for real training (a leg press, an all-day hike), narrow enough to catch a typo.
const MAX_LOAD_KG = 500;
const MAX_REPS = 300;
const MAX_HOLD_SECONDS = 2 * 60 * 60;
const MAX_CARDIO_SECONDS = 24 * 60 * 60;
const MAX_COUNT = 1000;

type RecipeDefinition = {
  fields: readonly RecipeFieldDefinition[];
  formatSummary: (metrics: Record<string, number>) => string;
  label: string;
  layoutKind: RecipeLayoutKind;
  processKind: RecipeProcessKind;
};

const recipeRegistry: Record<RecipeKey, RecipeDefinition> = {
  standard_load: {
    fields: [
      { defaultValue: 0, key: 'load', label: 'Load', min: 0, pickerMax: MAX_LOAD_KG, pickerMin: 0, step: 2.5, unit: 'kg' },
      { defaultValue: 8, key: 'reps', label: 'Reps', max: MAX_REPS, min: 0, pickerMax: MAX_REPS, pickerMin: 0, step: 1 },
      { defaultValue: 8, key: 'rpe', label: 'RPE', max: 10, min: 5, pickerMax: 10, pickerMin: 5, step: 0.5 },
    ],
    formatSummary: metrics => `${formatLoad(metrics.load)} × ${formatCount(metrics.reps, 'rep')} · RPE ${formatRpe(metrics.rpe)}`,
    label: 'Load + reps',
    layoutKind: 'standard',
    processKind: 'rest_after_log',
  },
  bodyweight_reps: {
    fields: [
      { defaultValue: 8, key: 'reps', label: 'Reps', max: MAX_REPS, min: 0, pickerMax: MAX_REPS, pickerMin: 0, step: 1 },
      { defaultValue: 8, key: 'rpe', label: 'RPE', max: 10, min: 5, pickerMax: 10, pickerMin: 5, step: 0.5 },
    ],
    formatSummary: metrics => `${formatCount(metrics.reps, 'rep')} · RPE ${formatRpe(metrics.rpe)}`,
    label: 'Bodyweight reps',
    layoutKind: 'standard',
    processKind: 'rest_after_log',
  },
  assist_bodyweight: {
    fields: [
      { defaultValue: 0, key: 'assistLoad', label: 'Assist', min: 0, pickerMax: MAX_LOAD_KG, pickerMin: 0, step: 2.5, unit: 'kg' },
      { defaultValue: 8, key: 'reps', label: 'Reps', max: MAX_REPS, min: 0, pickerMax: MAX_REPS, pickerMin: 0, step: 1 },
      { defaultValue: 8, key: 'rpe', label: 'RPE', max: 10, min: 5, pickerMax: 10, pickerMin: 5, step: 0.5 },
    ],
    formatSummary: metrics =>
      `${formatLoad(metrics.assistLoad)} assist × ${formatCount(metrics.reps, 'rep')} · RPE ${formatRpe(metrics.rpe)}`,
    label: 'Assisted bodyweight',
    layoutKind: 'standard',
    processKind: 'rest_after_log',
  },
  added_bodyweight: {
    fields: [
      { defaultValue: 0, key: 'addedLoad', label: 'Added load', min: 0, pickerMax: MAX_LOAD_KG, pickerMin: 0, step: 2.5, unit: 'kg' },
      { defaultValue: 8, key: 'reps', label: 'Reps', max: MAX_REPS, min: 0, pickerMax: MAX_REPS, pickerMin: 0, step: 1 },
      { defaultValue: 8, key: 'rpe', label: 'RPE', max: 10, min: 5, pickerMax: 10, pickerMin: 5, step: 0.5 },
    ],
    formatSummary: metrics =>
      `${formatCount(metrics.reps, 'rep')} + ${formatLoad(metrics.addedLoad)} · RPE ${formatRpe(metrics.rpe)}`,
    label: 'Weighted bodyweight',
    layoutKind: 'standard',
    processKind: 'rest_after_log',
  },
  hold: {
    fields: [
      { defaultValue: 30, key: 'duration', kind: 'duration', label: 'Duration', max: MAX_HOLD_SECONDS, min: 0, pickerMax: MAX_HOLD_SECONDS, pickerMin: 0, step: 1, unit: 's' },
      { defaultValue: 8, key: 'rpe', label: 'RPE', max: 10, min: 5, pickerMax: 10, pickerMin: 5, step: 0.5 },
    ],
    formatSummary: metrics => `${formatDuration(metrics.duration)} · RPE ${formatRpe(metrics.rpe)}`,
    label: 'Hold',
    layoutKind: 'standard',
    processKind: 'rest_after_log',
  },
  weighted_hold: {
    fields: [
      { defaultValue: 30, key: 'duration', kind: 'duration', label: 'Duration', max: MAX_HOLD_SECONDS, min: 0, pickerMax: MAX_HOLD_SECONDS, pickerMin: 0, step: 1, unit: 's' },
      { defaultValue: 0, key: 'load', label: 'Load', min: 0, pickerMax: MAX_LOAD_KG, pickerMin: 0, step: 2.5, unit: 'kg' },
      { defaultValue: 8, key: 'rpe', label: 'RPE', max: 10, min: 5, pickerMax: 10, pickerMin: 5, step: 0.5 },
    ],
    formatSummary: metrics =>
      `${formatDuration(metrics.duration)} + ${formatLoad(metrics.load)} · RPE ${formatRpe(metrics.rpe)}`,
    label: 'Weighted hold',
    layoutKind: 'standard',
    processKind: 'rest_after_log',
  },
  mobility_duration_intensity: {
    fields: [
      { defaultValue: 45, key: 'duration', kind: 'duration', label: 'Duration', max: MAX_HOLD_SECONDS, min: 0, pickerMax: MAX_HOLD_SECONDS, pickerMin: 0, step: 1, unit: 's' },
      { defaultValue: 6, key: 'intensity', label: 'Intensity', max: 10, min: 1, pickerMax: 10, pickerMin: 1, step: 0.5 },
    ],
    formatSummary: metrics => `${formatDuration(metrics.duration)} · Intensity ${formatRpe(metrics.intensity)}`,
    label: 'Mobility',
    layoutKind: 'standard',
    processKind: 'rest_after_log',
  },
  unilateral_load_pair: {
    fields: [
      {
        defaultValue: 0,
        group: 'left',
        key: 'leftLoad',
        label: 'Left load',
        min: 0,
        pickerMax: MAX_LOAD_KG,
        pickerMin: 0,
        step: 2.5,
        unit: 'kg',
      },
      {
        defaultValue: 0,
        group: 'right',
        key: 'rightLoad',
        label: 'Right load',
        min: 0,
        pickerMax: MAX_LOAD_KG,
        pickerMin: 0,
        step: 2.5,
        unit: 'kg',
      },
      { defaultValue: 8, group: 'shared', key: 'reps', label: 'Reps', max: MAX_REPS, min: 0, pickerMax: MAX_REPS, pickerMin: 0, step: 1 },
      { defaultValue: 8, group: 'shared', key: 'rpe', label: 'RPE', max: 10, min: 5, pickerMax: 10, pickerMin: 5, step: 0.5 },
    ],
    formatSummary: metrics =>
      `L ${formatNumber(metrics.leftLoad)} / R ${formatNumber(metrics.rightLoad)} kg × ${formatCount(metrics.reps, 'rep')} · RPE ${formatRpe(metrics.rpe)}`,
    label: 'Unilateral load pair',
    layoutKind: 'unilateral_pair',
    processKind: 'rest_after_log',
  },
  unilateral_reps_pair: {
    fields: [
      { defaultValue: 8, group: 'left', key: 'leftReps', label: 'Left reps', max: MAX_REPS, min: 0, pickerMax: MAX_REPS, pickerMin: 0, step: 1 },
      { defaultValue: 8, group: 'right', key: 'rightReps', label: 'Right reps', max: MAX_REPS, min: 0, pickerMax: MAX_REPS, pickerMin: 0, step: 1 },
      { defaultValue: 8, group: 'shared', key: 'rpe', label: 'RPE', max: 10, min: 5, pickerMax: 10, pickerMin: 5, step: 0.5 },
    ],
    formatSummary: metrics =>
      `L ${formatCount(metrics.leftReps, 'rep')} / R ${formatCount(metrics.rightReps, 'rep')} · RPE ${formatRpe(metrics.rpe)}`,
    label: 'Unilateral reps pair',
    layoutKind: 'unilateral_pair',
    processKind: 'rest_after_log',
  },
  unilateral_duration_rpe_pair: {
    fields: [
      {
        defaultValue: 30,
        group: 'left',
        key: 'leftDuration',
        kind: 'duration',
        label: 'Duration',
        max: MAX_HOLD_SECONDS,
        min: 0,
        pickerMax: MAX_HOLD_SECONDS,
        pickerMin: 0,
        step: 1,
        unit: 's',
      },
      {
        defaultValue: 30,
        group: 'right',
        key: 'rightDuration',
        kind: 'duration',
        label: 'Duration',
        max: MAX_HOLD_SECONDS,
        min: 0,
        pickerMax: MAX_HOLD_SECONDS,
        pickerMin: 0,
        step: 1,
        unit: 's',
      },
      { defaultValue: 8, group: 'shared', key: 'rpe', label: 'RPE', max: 10, min: 5, pickerMax: 10, pickerMin: 5, step: 0.5 },
    ],
    formatSummary: metrics =>
      `L ${formatDuration(metrics.leftDuration)} / R ${formatDuration(metrics.rightDuration)} · RPE ${formatRpe(metrics.rpe)}`,
    label: 'Unilateral duration pair',
    layoutKind: 'unilateral_pair',
    processKind: 'rest_after_log',
  },
  unilateral_duration_distance_load_pair: {
    fields: [
      {
        defaultValue: 30,
        group: 'left',
        key: 'leftDuration',
        kind: 'duration',
        label: 'Duration',
        max: MAX_HOLD_SECONDS,
        min: 0,
        pickerMax: MAX_HOLD_SECONDS,
        pickerMin: 0,
        step: 1,
        unit: 's',
      },
      {
        defaultValue: 30,
        group: 'right',
        key: 'rightDuration',
        kind: 'duration',
        label: 'Duration',
        max: MAX_HOLD_SECONDS,
        min: 0,
        pickerMax: MAX_HOLD_SECONDS,
        pickerMin: 0,
        step: 1,
        unit: 's',
      },
      {
        defaultValue: 0,
        group: 'shared',
        key: 'distance',
        label: 'Distance',
        min: 0,
        max: 1000,
        pickerMin: 0,
        pickerMax: 1000,
        step: 0.1,
        unit: 'km',
      },
      {
        defaultValue: 0,
        group: 'shared',
        key: 'load',
        label: 'Load',
        min: 0,
        max: 300,
        pickerMin: 0,
        pickerMax: 300,
        step: 2.5,
        unit: 'kg',
      },
    ],
    formatSummary: metrics =>
      `L ${formatDuration(metrics.leftDuration)} / R ${formatDuration(metrics.rightDuration)} · ${formatDistance(metrics.distance)} · ${formatLoad(metrics.load)}`,
    label: 'Unilateral carry pair',
    layoutKind: 'unilateral_pair',
    processKind: 'rest_after_log',
  },
  cardio_manual_duration_rpe: {
    fields: [
      { defaultValue: 1800, key: 'duration', kind: 'duration', label: 'Duration', min: 0, max: MAX_CARDIO_SECONDS, pickerMin: 0, pickerMax: MAX_CARDIO_SECONDS, pickerStep: 60, step: 1, unit: 's' },
      { defaultValue: 6, key: 'rpe', label: 'RPE', max: 10, min: 1, pickerMax: 10, pickerMin: 1, step: 0.5 },
    ],
    formatSummary: metrics => `${formatDuration(metrics.duration)} · RPE ${formatRpe(metrics.rpe)}`,
    label: 'Cardio manual (duration)',
    layoutKind: 'cardio_manual',
    processKind: 'none',
  },
  cardio_manual_distance_time_rpe: {
    fields: [
      { defaultValue: 1, key: 'distance', label: 'Distance', min: 0, max: 1000, pickerMin: 0, pickerMax: 1000, step: 0.1, unit: 'km' },
      { defaultValue: 600, key: 'time', kind: 'duration', label: 'Time', min: 0, max: MAX_CARDIO_SECONDS, pickerMin: 0, pickerMax: MAX_CARDIO_SECONDS, pickerStep: 60, step: 1, unit: 's' },
      { defaultValue: 6, key: 'rpe', label: 'RPE', max: 10, min: 1, pickerMax: 10, pickerMin: 1, step: 0.5 },
    ],
    formatSummary: metrics =>
      `${formatDistanceInTime(metrics.distance, metrics.time)} · RPE ${formatRpe(metrics.rpe)}`,
    label: 'Cardio manual (distance/time)',
    layoutKind: 'cardio_manual',
    processKind: 'none',
  },
  cardio_live_duration_distance: {
    fields: [
      { defaultValue: 0, key: 'duration', kind: 'duration', label: 'Duration', min: 0, max: MAX_CARDIO_SECONDS, pickerMin: 0, pickerMax: MAX_CARDIO_SECONDS, step: 1, unit: 's' },
      {
        adjustInLiveTracking: true,
        defaultValue: 0,
        key: 'distance',
        label: 'Distance',
        min: 0,
        max: 1000,
        pickerMin: 0,
        pickerMax: 1000,
        step: 0.1,
        unit: 'km',
      },
    ],
    formatSummary: metrics => formatDistanceInTime(metrics.distance, metrics.duration),
    label: 'Cardio live (distance)',
    layoutKind: 'cardio_live',
    processKind: 'live_cardio',
  },
  cardio_live_duration_distance_pace: {
    fields: [
      { defaultValue: 0, key: 'duration', kind: 'duration', label: 'Duration', min: 0, max: MAX_CARDIO_SECONDS, pickerMin: 0, pickerMax: MAX_CARDIO_SECONDS, step: 1, unit: 's' },
      {
        adjustInLiveTracking: true,
        defaultValue: 0,
        key: 'distance',
        label: 'Distance',
        min: 0,
        max: 1000,
        pickerMin: 0,
        pickerMax: 1000,
        step: 0.1,
        unit: 'km',
      },
      {
        adjustInLiveTracking: true,
        defaultValue: 0,
        key: 'pace',
        label: 'Speed',
        min: 0,
        max: 60,
        pickerMin: 0,
        pickerMax: 60,
        step: 0.1,
        unit: 'km/h',
      },
    ],
    formatSummary: metrics =>
      [formatDistanceInTime(metrics.distance, metrics.duration), formatSpeed(metrics)].filter(Boolean).join(' · '),
    label: 'Cardio live (distance + pace)',
    layoutKind: 'cardio_live',
    processKind: 'live_cardio',
  },
  cardio_live_duration_distance_load: {
    fields: [
      { defaultValue: 0, key: 'duration', kind: 'duration', label: 'Duration', min: 0, max: MAX_CARDIO_SECONDS, pickerMin: 0, pickerMax: MAX_CARDIO_SECONDS, step: 1, unit: 's' },
      {
        adjustInLiveTracking: true,
        defaultValue: 0,
        key: 'distance',
        label: 'Distance',
        min: 0,
        max: 1000,
        pickerMin: 0,
        pickerMax: 1000,
        step: 0.1,
        unit: 'km',
      },
      {
        adjustInLiveTracking: true,
        defaultValue: 0,
        key: 'load',
        label: 'Load',
        min: 0,
        max: 300,
        pickerMin: 0,
        pickerMax: 300,
        step: 1,
        unit: 'kg',
      },
    ],
    formatSummary: metrics =>
      [formatDistanceInTime(metrics.distance, metrics.duration), metrics.load > 0 ? formatLoad(metrics.load) : null].filter(Boolean).join(' · '),
    label: 'Cardio live (distance + load)',
    layoutKind: 'cardio_live',
    processKind: 'live_cardio',
  },
  cardio_live_duration_floors: {
    fields: [
      { defaultValue: 0, key: 'duration', kind: 'duration', label: 'Duration', min: 0, max: MAX_CARDIO_SECONDS, pickerMin: 0, pickerMax: MAX_CARDIO_SECONDS, step: 1, unit: 's' },
      {
        adjustInLiveTracking: true,
        defaultValue: 0,
        key: 'floors',
        label: 'Floors',
        min: 0,
        max: 300,
        pickerMin: 0,
        pickerMax: 300,
        step: 1,
        unit: 'floors',
      },
    ],
    formatSummary: metrics => metrics.floors > 0
      ? `${formatNumber(metrics.floors)} floors in ${formatDuration(metrics.duration)}`
      : formatDuration(metrics.duration),
    label: 'Cardio live (floors)',
    layoutKind: 'cardio_live',
    processKind: 'live_cardio',
  },
  // Laps, rounds, attempts: the exercise says what is counted, and a set keeps it as the name of
  // the number ({ laps: 5, rpe: 7 }), so a logged set reads by itself.
  count: {
    fields: [
      { defaultValue: 1, key: 'count', label: 'Count', max: MAX_COUNT, min: 0, pickerMax: MAX_COUNT, pickerMin: 0, step: 1 },
      { defaultValue: 6, key: 'rpe', label: 'RPE', max: 10, min: 1, pickerMax: 10, pickerMin: 1, step: 0.5 },
    ],
    formatSummary: metrics => `${formatCounted(metrics)} · RPE ${formatRpe(metrics.rpe)}`,
    label: 'Count',
    layoutKind: 'standard',
    processKind: 'rest_after_log',
  },
  count_time: {
    fields: [
      { defaultValue: 1, key: 'count', label: 'Count', max: MAX_COUNT, min: 0, pickerMax: MAX_COUNT, pickerMin: 0, step: 1 },
      { defaultValue: 600, key: 'time', kind: 'duration', label: 'Time', min: 0, max: MAX_CARDIO_SECONDS, pickerMin: 0, pickerMax: MAX_CARDIO_SECONDS, pickerStep: 15, step: 1, unit: 's' },
      { defaultValue: 6, key: 'rpe', label: 'RPE', max: 10, min: 1, pickerMax: 10, pickerMin: 1, step: 0.5 },
    ],
    formatSummary: metrics => [
      metrics.time > 0 ? `${formatCounted(metrics)} in ${formatDuration(metrics.time)}` : formatCounted(metrics),
      `RPE ${formatRpe(metrics.rpe)}`,
    ].join(' · '),
    label: 'Count and time',
    layoutKind: 'standard',
    processKind: 'rest_after_log',
  },
};

/** Every number a recipe other than a count can record. Anything else in a set is what was counted. */
const metricKeys = new Set(Object.values(recipeRegistry).flatMap(({ fields }) => fields.map(field => field.key)).filter(key => key !== 'count'));
const COUNT_UNIT_MAX = 20;

/** What an exercise counts, as its sets store it: "Laps " is "laps". Null when it can't be used. */
export function cleanCountUnit(text: string | undefined) {
  const unit = text?.trim().toLowerCase().replace(/\s+/g, ' ') ?? '';
  return /^[a-z][a-z -]*$/.test(unit) && unit.length <= COUNT_UNIT_MAX && !metricKeys.has(unit) ? unit : null;
}

/** What a set counted, and how many. */
export function countedIn(metrics: Record<string, number>) {
  const entry = Object.entries(metrics).find(([key]) => !metricKeys.has(key));
  return entry ? { unit: entry[0], value: entry[1] } : null;
}

const recipeComparisonKinds: Record<RecipeKey, ComparisonKind> = {
  added_bodyweight: 'volume',
  assist_bodyweight: 'volume',
  bodyweight_reps: 'reps',
  cardio_live_duration_distance: 'distance',
  cardio_live_duration_distance_load: 'distance',
  cardio_live_duration_distance_pace: 'distance',
  cardio_live_duration_floors: 'floors',
  cardio_manual_distance_time_rpe: 'distance',
  cardio_manual_duration_rpe: 'duration',
  count: 'count',
  count_time: 'count',
  hold: 'duration',
  mobility_duration_intensity: 'duration',
  standard_load: 'volume',
  unilateral_duration_distance_load_pair: 'distance',
  unilateral_duration_rpe_pair: 'duration',
  unilateral_load_pair: 'volume',
  unilateral_reps_pair: 'reps',
  weighted_hold: 'duration',
};

export function getRecipeDefinition(recipeKey: RecipeKey) {
  return recipeRegistry[recipeKey];
}

function mapCatalogRecipeKey(row: RecipeMappingInput): RecipeKey | null {
  const exerciseClass = normalizeExerciseClass(row.exerciseClass);
  const laterality = normalizeLaterality(row.laterality);
  const cardioLiveTrackable = isCardioLiveTrackable(row, exerciseClass);
  const cardioManual = isCardioManualRow(row, exerciseClass);

  switch (row.rawMetricRecipe) {
    case 'load+reps+rpe':
      return 'standard_load';
    case 'reps+rpe':
      if (laterality === 'unilateral') {
        return 'unilateral_reps_pair';
      }
      return 'bodyweight_reps';
    case 'assist_load+reps+rpe':
      return 'assist_bodyweight';
    case 'added_load+reps+rpe':
      return 'added_bodyweight';
    case 'duration+load+rpe':
      return 'weighted_hold';
    case 'left_load+right_load+reps+rpe':
      return 'unilateral_load_pair';
    case 'left_reps+right_reps+rpe':
      return 'unilateral_reps_pair';
    case 'duration+intensity':
      if (isMobilityRow(exerciseClass)) {
        return 'mobility_duration_intensity';
      }
      return null;
    case 'duration+rpe':
      if (isMobilityRow(exerciseClass)) {
        return 'mobility_duration_intensity';
      }
      if (laterality === 'unilateral' && (row.isHold || exerciseClass === 'hold')) {
        return 'unilateral_duration_rpe_pair';
      }
      if (row.isHold || exerciseClass === 'hold') {
        return 'hold';
      }
      if (cardioManual) {
        return 'cardio_manual_duration_rpe';
      }
      if (row.isCardio && !cardioLiveTrackable) {
        return 'cardio_manual_duration_rpe';
      }
      return null;
    case 'distance+time+rpe':
      if (!row.isCardio) {
        return 'hold';
      }
      // Keep the explicit RPE metric for this source recipe. Mapping this to
      // a live-cardio recipe would silently drop RPE from the captured set.
      if (cardioManual || cardioLiveTrackable) {
        return 'cardio_manual_distance_time_rpe';
      }
      return 'cardio_manual_distance_time_rpe';
    case 'duration+distance':
      if (!row.isCardio) return 'hold';
      return cardioLiveTrackable ? 'cardio_live_duration_distance' : null;
    case 'duration+distance+pace':
      return cardioLiveTrackable ? 'cardio_live_duration_distance_pace' : null;
    case 'duration+distance+load':
      if (laterality === 'unilateral' && !row.isCardio) {
        return 'unilateral_duration_distance_load_pair';
      }
      return cardioLiveTrackable ? 'cardio_live_duration_distance_load' : 'weighted_hold';
    // Carries and sleds are logged as a weight moved for a time.
    case 'distance+time+load':
      return cardioLiveTrackable ? 'cardio_live_duration_distance_load' : 'weighted_hold';
    case 'distance+load+time+rpe':
      return 'weighted_hold';
    case 'duration+calories':
      return 'cardio_manual_duration_rpe';
    case 'duration+floors':
      return cardioLiveTrackable ? 'cardio_live_duration_floors' : null;
    case 'count+rpe':
      return 'count';
    case 'count+time+rpe':
      return 'count_time';
    default:
      return null;
  }
}

function normalizeExerciseClass(value: string) {
  return value.trim().toLowerCase();
}

function normalizeLaterality(value?: string) {
  return value?.trim().toLowerCase() ?? '';
}

function isCardioManualRow(row: RecipeMappingInput, exerciseClass: string) {
  return row.isCardio && exerciseClass === 'cardio-manual';
}

function isMobilityRow(exerciseClass: string) {
  return exerciseClass === 'mobility' || exerciseClass === 'stretch' || exerciseClass === 'stretching';
}

function isCardioLiveTrackable(row: RecipeMappingInput, exerciseClass: string) {
  return row.isCardio && row.supportsLiveTracking && exerciseClass === 'cardio-live';
}

function isLegacyEmptyMetricRecipe(value: string) {
  const normalized = value.trim().toLowerCase();
  return normalized.length === 0 || normalized === 'legacy-empty';
}

function getVolumeComparisonScalar(
  recipeKey: RecipeKey,
  metrics: Record<string, number>,
  derivedEffectiveLoadKg?: number | null,
  context?: ModifierAwareCalculationContext,
) {
  const reps = getCompletedRepCount(metrics) * getRangeOfMotionWorkMultiplier(context?.setOutcome);
  const normalizedDerivedLoad = finiteOrZero(derivedEffectiveLoadKg ?? 0);

  if (reps > 0 && normalizedDerivedLoad > 0) {
    return roundMetric(normalizedDerivedLoad * reps);
  }

  if (recipeKey === 'unilateral_load_pair') {
    return roundMetric((finiteOrZero(metrics.leftLoad) + finiteOrZero(metrics.rightLoad)) * reps);
  }

  if (recipeKey === 'assist_bodyweight') {
    return roundMetric(finiteOrZero(metrics.assistLoad) * reps);
  }

  if (recipeKey === 'added_bodyweight') {
    return roundMetric(finiteOrZero(metrics.addedLoad) * reps);
  }

  return roundMetric(finiteOrZero(metrics.load) * reps);
}

/** `countUnit` is what the exercise counts, for the recipes that count something. */
export function getRecipeFieldDefinitions(recipeKey: RecipeKey, countUnit?: string): readonly RecipeFieldDefinition[] {
  const { fields } = recipeRegistry[recipeKey];
  return countUnit
    ? fields.map(field => field.key === 'count' ? { ...field, key: countUnit, label: countUnit[0].toUpperCase() + countUnit.slice(1) } : field)
    : fields;
}

export function getRecipeInitialMetrics(recipeKey: RecipeKey, previousMetrics?: Record<string, number> | null, countUnit?: string) {
  const initialMetrics: Record<string, number> = {};

  for (const field of getRecipeFieldDefinitions(recipeKey, countUnit)) {
    const rawValue = previousMetrics?.[field.key] ?? field.defaultValue;
    initialMetrics[field.key] = normalizeMetricForField(field, rawValue);
  }

  return initialMetrics;
}

export function prepareRecipeCaptureInput(
  recipeKey: RecipeKey,
  previousMetrics?: Record<string, number> | null,
  countUnit?: string,
) {
  const definition = getRecipeDefinition(recipeKey);

  return {
    fields: getRecipeFieldDefinitions(recipeKey, countUnit),
    initialMetrics: getRecipeInitialMetrics(recipeKey, previousMetrics, countUnit),
    layoutKind: definition.layoutKind,
    previousMetrics: previousMetrics ?? null,
    processKind: definition.processKind,
    recipeKey,
  };
}

export function prepareLiveCardioInput(recipeKey: LiveCardioRecipeKey) {
  const definition = getRecipeDefinition(recipeKey);
  const initialMetrics = getRecipeInitialMetrics(recipeKey);
  const trackedFields = getLiveCardioTrackedFields(recipeKey);

  return {
    initialMetrics,
    layoutKind: definition.layoutKind,
    processKind: definition.processKind,
    recipeKey,
    trackedFields,
    trackedMetrics: Object.fromEntries(
      trackedFields.map(field => [field.key, initialMetrics[field.key] ?? field.defaultValue]),
    ),
  };
}

export function getLiveCardioTrackedFields(recipeKey: RecipeKey) {
  if (recipeRegistry[recipeKey].processKind !== 'live_cardio') {
    return [];
  }

  return recipeRegistry[recipeKey].fields.filter(field => field.adjustInLiveTracking);
}

function isSupportedRecipeKey(value: string): value is RecipeKey {
  return supportedRecipeKeys.includes(value as RecipeKey);
}

export function resolveCatalogRecipeKey(input: {
  exerciseClass: string;
  isCardio: boolean;
  isHold: boolean;
  laterality?: string;
  rawMetricRecipe: string;
  recipeKey?: string | null;
  supportsLiveTracking: boolean;
}): RecipeKey | null {
  const mapped = mapCatalogRecipeKey({
    exerciseClass: input.exerciseClass,
    isCardio: input.isCardio,
    isHold: input.isHold,
    laterality: input.laterality,
    rawMetricRecipe: input.rawMetricRecipe,
    supportsLiveTracking: input.supportsLiveTracking,
  });

  if (mapped) {
    return mapped;
  }

  if (isLegacyEmptyMetricRecipe(input.rawMetricRecipe) && input.recipeKey && isSupportedRecipeKey(input.recipeKey)) {
    return input.recipeKey;
  }

  return null;
}

export function getComparisonScalarForRecipe(
  recipeKey: RecipeKey,
  metrics: Record<string, number>,
  derivedEffectiveLoadKg?: number | null,
  context?: ModifierAwareCalculationContext,
) {
  const comparisonKind = recipeComparisonKinds[recipeKey];

  switch (comparisonKind) {
    case 'volume':
      return getVolumeComparisonScalar(recipeKey, metrics, derivedEffectiveLoadKg, context);
    case 'reps':
      return getCompletedRepCount(metrics) * getRangeOfMotionWorkMultiplier(context?.setOutcome);
    case 'duration':
      return roundMetric(
        finiteOrZero(metrics.duration) + finiteOrZero(metrics.leftDuration) + finiteOrZero(metrics.rightDuration),
      );
    case 'distance':
      // Hybrid carry recipes intentionally compare PRs by distance for now.
      return roundMetric(finiteOrZero(metrics.distance));
    case 'floors':
      return roundMetric(finiteOrZero(metrics.floors));
    case 'count':
      return roundMetric(countedIn(metrics)?.value ?? 0);
    case 'load':
      return roundMetric(finiteOrZero(metrics.load));
    default:
      return 0;
  }
}

export function isLiveCardioRecipeKey(recipeKey: RecipeKey): recipeKey is LiveCardioRecipeKey {
  return recipeRegistry[recipeKey].processKind === 'live_cardio';
}

export function summarizeMetrics(recipeKey: RecipeKey, metrics: Record<string, number>) {
  const fields = getRecipeFieldDefinitions(recipeKey, countedIn(metrics)?.unit);
  const hasCompleteRecipeMetrics = fields.every(field => typeof metrics[field.key] === 'number');

  if (hasCompleteRecipeMetrics) {
    return recipeRegistry[recipeKey].formatSummary(metrics);
  }

  return summarizeAvailableMetrics(metrics);
}

export function validateRecipeMetrics(recipeKey: RecipeKey, metrics: Record<string, number>, countUnit?: string) {
  const fields = getRecipeFieldDefinitions(recipeKey, countUnit);
  const seenKeys = Object.keys(metrics);

  if (seenKeys.length !== fields.length) {
    throw new Error(`Expected ${fields.length} metrics for ${recipeKey}, received ${seenKeys.length}.`);
  }

  const normalized: Record<string, number> = {};

  for (const field of fields) {
    const value = metrics[field.key];

    if (typeof value !== 'number' || Number.isNaN(value) || !Number.isFinite(value)) {
      throw new Error(`${field.label} must be a finite number.`);
    }

    if (field.min !== undefined && value < field.min) {
      throw new Error(`${field.label} must be at least ${field.min}.`);
    }

    if (field.max !== undefined && value > field.max) {
      throw new Error(`${field.label} must be at most ${field.max}.`);
    }

    normalized[field.key] = roundMetric(value);
  }

  for (const key of seenKeys) {
    if (!fields.some(field => field.key === key)) {
      throw new Error(`Unexpected metric key: ${key}.`);
    }
  }

  return normalized;
}

function formatCount(value: number, unit: string) {
  const rounded = roundMetric(value);
  return `${rounded} ${rounded === 1 ? unit : `${unit}s`}`;
}

/** "5 laps", "1 lap". What is counted is kept in the plural. */
function formatCounted(metrics: Record<string, number>) {
  const { unit, value } = countedIn(metrics) ?? { unit: 'times', value: 0 };
  const counted = unit === 'count' ? 'times' : unit;
  const one = counted.replace(/ies$/, 'y').replace(/(ss|x|ch|sh)es$/, '$1').replace(/([^s])s$/, '$1');
  return `${formatNumber(value)} ${value === 1 ? one : counted}`;
}

function formatDistance(value: number) {
  return `${formatNumber(value)} km`;
}

function formatDuration(value: number) {
  const totalSeconds = Math.max(0, Math.round(value));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const seconds = (totalSeconds % 60).toString().padStart(2, '0');
  return hours > 0 ? `${hours}:${minutes.toString().padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`;
}

/** A distance or time left at zero was not recorded, so it is not part of what was done. */
function formatDistanceInTime(distanceKm: number, seconds: number) {
  if (distanceKm <= 0) return formatDuration(seconds);
  return seconds > 0 ? `${formatDistance(distanceKm)} in ${formatDuration(seconds)}` : formatDistance(distanceKm);
}

function formatSpeed(metrics: Record<string, number>) {
  return metrics.pace > 0 ? `${formatNumber(metrics.pace)} km/h` : null;
}

function formatLoad(value: number) {
  return `${formatNumber(value)} kg`;
}

function formatNumber(value: number) {
  return roundMetric(value).toString();
}

const formatRpe = (value: number) => roundMetric(value).toString();

function summarizeAvailableMetrics(metrics: Record<string, number>) {
  const parts: string[] = [];
  const distance = finiteOrNull(metrics.distance);
  const duration = finiteOrNull(metrics.duration ?? metrics.time);
  const reps = finiteOrNull(metrics.reps);
  const load = finiteOrNull(metrics.load ?? metrics.addedLoad ?? metrics.assistLoad);
  const rpe = finiteOrNull(metrics.rpe);

  if (distance !== null && duration !== null) {
    parts.push(`${formatDistance(distance)} in ${formatDuration(duration)}`);
  } else if (distance !== null) {
    parts.push(formatDistance(distance));
  } else if (duration !== null) {
    parts.push(formatDuration(duration));
  }

  if (reps !== null) {
    parts.push(formatCount(reps, 'rep'));
  }

  if (load !== null) {
    parts.push(formatLoad(load));
  }

  if (rpe !== null) {
    parts.push(`RPE ${formatRpe(rpe)}`);
  }

  return parts.length > 0 ? parts.join(' · ') : 'Logged';
}

function finiteOrNull(value: number | undefined) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function finiteOrZero(value: number | undefined) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

export function getSetRepCount(metrics: Record<string, number>) {
  const reps = finiteOrZero(metrics.reps) + finiteOrZero(metrics.leftReps) + finiteOrZero(metrics.rightReps);
  return roundMetric(reps);
}

export function roundMetric(value: number) {
  return Number.isInteger(value) ? value : Number(value.toFixed(2));
}

function normalizeMetricForField(field: RecipeFieldDefinition, value: number) {
  const min = field.min ?? field.pickerMin;
  const max = field.max ?? field.pickerMax;
  const clamped = Math.max(min, Math.min(max, value));
  return roundMetric(clamped);
}
