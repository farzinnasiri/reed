/** The lifts and machines most people mean by a one-word search: "bench", "squat", "curl". Listed first when they match. */
export const COMMON_EXERCISE_IDS: ReadonlySet<string> = new Set([
  'barbell-bench-press', 'dumbbell-flat-bench-press', 'barbell-incline-bench-press', 'dumbbell-incline-bench-press', 'smith-machine-bench-press',
  'barbell-back-squat', 'barbell-front-squat', 'goblet-squat', 'bulgarian-split-squat', 'leg-press', 'leg-extension', 'lying-leg-curl', 'seated-leg-curl',
  'barbell-deadlift', 'barbell-romanian-deadlift', 'dumbbell-romanian-deadlift', 'trap-bar-deadlift', 'barbell-hip-thrust', 'standing-calf-raise',
  'dumbbell-walking-lunge', 'reverse-lunge', 'pull-up', 'chin-up', 'dip', 'push-up', 'cable-lat-pulldown', 'seated-cable-row', 'barbell-bent-over-row',
  'dumbbell-one-arm-row', 'standing-barbell-overhead-press', 'dumbbell-seated-shoulder-press', 'shoulder-press-machine', 'dumbbell-lateral-raise',
  'face-pull', 'pec-deck', 'cable-chest-fly', 'barbell-curl', 'dumbbell-hammer-curl', 'alternating-dumbbell-curl', 'triceps-pushdown',
  'plank', 'crunch', 'hanging-leg-raise', 'outdoor-run', 'treadmill-run', 'outdoor-walk', 'outdoor-cycle', 'stationary-bike', 'row-erg', 'swimming',
]);
