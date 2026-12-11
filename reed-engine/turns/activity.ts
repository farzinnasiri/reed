// What Reed is doing while he thinks, in words the person sees under his name ("Looking at your
// squat"). Each label comes from the tool that is actually running, so it is never invented
// progress. Tools that only note something down keep the label that was already showing.

type Args = Record<string, unknown>;

const text = (value: unknown, max = 28) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

const LABELS: Record<string, (args: Args) => string> = {
  training_summary: () => 'Looking over your training',
  list_sessions: () => 'Checking your sessions',
  get_session: () => 'Opening that session',
  list_sets: () => 'Going through your sets',
  analyze_training: () => 'Running the numbers',
  exercise_history: args => (text(args.exercise) ? `Looking at your ${text(args.exercise).toLowerCase()}` : 'Looking at that exercise'),
  bodyweight_trend: () => 'Looking at your weigh-ins',
  training_goals: () => 'Checking your goals',
  search_exercises: () => 'Finding the right exercise',
  calculate: () => 'Doing the maths',
  planning_options: () => 'Putting a session together',
  propose_plan: () => 'Putting a session together',
  workout_options: () => 'Looking at your options',
  propose_workout_change: () => 'Changing your workout',
  make_exercise: args => (text(args.name) ? `Making ${text(args.name)}` : 'Making an exercise'),
  recall: () => 'Looking back through our chats',
  read_skill: () => 'Thinking it through',
  think_harder: () => 'Thinking it through',
  look_again: () => 'Looking at your photo again',
  web_search: () => 'Looking that up',
  propose_commitment: () => 'Shaping a challenge',
};

const SPECIALISTS: Record<string, string> = {
  analyst: 'Digging into your history',
  researcher: 'Looking that up',
};

/** The label for a tool that is starting, or null to keep the current one. */
export function activityLabel(tool: string, args: Args): string | null {
  if (tool === 'task') return SPECIALISTS[text(args.subagent_type, 40)] ?? 'Digging deeper';
  return LABELS[tool]?.(args) ?? null;
}
