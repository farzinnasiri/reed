import type Ionicons from '@expo/vector-icons/Ionicons';
import { createSeededRandom } from './seeded-random';

type Intent = 'planning' | 'reflection' | 'recovery' | 'checkin' | 'technique';
type HomeSuggestion = { id: string; label: string; icon: keyof typeof Ionicons.glyphMap; intent: Intent };
export type SuggestionContext = {
  hour: number;
  weekday: number;
  activeSession: boolean;
  trainedToday: boolean;
  activeDays: number;
  targetDays: number | null;
  hasTrainingHistory: boolean;
  hasGoal: boolean;
};

const HOME_SUGGESTIONS: HomeSuggestion[] = [
  { id: 'plan-today', label: 'Plan my day', icon: 'calendar-outline', intent: 'planning' },
  { id: 'next-focus', label: 'What’s next?', icon: 'compass-outline', intent: 'planning' },
  { id: 'week-review', label: 'Review my week', icon: 'calendar-number-outline', intent: 'reflection' },
  { id: 'check-progress', label: 'Am I improving?', icon: 'trending-up-outline', intent: 'reflection' },
  { id: 'check-in', label: 'Let’s check in', icon: 'chatbubble-ellipses-outline', intent: 'checkin' },
  { id: 'recovery', label: 'How do I recover?', icon: 'battery-charging-outline', intent: 'recovery' },
  { id: 'wind-down', label: 'Help me wind down', icon: 'moon-outline', intent: 'recovery' },
  { id: 'short-session', label: 'I’m short on time', icon: 'timer-outline', intent: 'planning' },
  { id: 'technique', label: 'Check my form', icon: 'body-outline', intent: 'technique' },
  { id: 'balance-week', label: 'Balance my week', icon: 'grid-outline', intent: 'planning' },
  { id: 'restart', label: 'Help me restart', icon: 'refresh-outline', intent: 'checkin' },
  { id: 'goal-check', label: 'Check my goal', icon: 'flag-outline', intent: 'reflection' },
  { id: 'workout-focus', label: 'What’s my focus?', icon: 'barbell-outline', intent: 'planning' },
];

function weight(item: HomeSuggestion, context: SuggestionContext) {
  const { hour, weekday, activeDays, activeSession, trainedToday, hasTrainingHistory, hasGoal, targetDays } = context;
  const evening = hour >= 18 || hour < 5;
  switch (item.id) {
    case 'week-review': return activeDays > 0 ? weekday === 0 || weekday >= 5 ? 10 : 3 : 0;
    case 'check-progress': return hasTrainingHistory ? 4 : 0;
    case 'goal-check': return hasGoal ? 5 : 0;
    case 'workout-focus': return activeSession ? 12 : 0;
    case 'plan-today': return activeSession || trainedToday ? 0 : evening ? 2 : 9;
    case 'next-focus': return activeSession ? 0 : trainedToday ? 3 : 6;
    case 'short-session': return activeSession || trainedToday ? 0 : evening ? 3 : 5;
    case 'balance-week': return activeSession ? 0 : weekday >= 1 && weekday <= 4 ? 5 : 2;
    case 'restart': return activeSession || activeDays > 0 ? 0 : 7;
    case 'recovery': return trainedToday || targetDays !== null && activeDays >= targetDays ? 10 : hasTrainingHistory ? 4 : 2;
    case 'wind-down': return evening ? 10 : 0;
    case 'technique': return activeSession ? 7 : 3;
    default: return 5;
  }
}

// A seeded weighted draw: relevance wins over variety, and unrelated renders never reshuffle it.
// The two visible questions should offer different directions.
export function selectHomeSuggestions(context: SuggestionContext, seed: number): HomeSuggestion[] {
  const random = createSeededRandom(seed);
  const ranked = HOME_SUGGESTIONS.map(item => {
    const relevance = weight(item, context);
    return { item, relevance, rank: -Math.log(Math.max(Number.EPSILON, random())) / Math.max(relevance, Number.EPSILON) };
  }).filter(item => item.relevance > 0).sort((a, b) => a.rank - b.rank);
  const result: HomeSuggestion[] = [];
  for (const { item } of ranked) {
    if (item.intent === result[0]?.intent) continue;
    result.push(item);
    if (result.length === 2) break;
  }
  return result;
}
