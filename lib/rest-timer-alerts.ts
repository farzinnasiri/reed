import { restCompleted } from '@/design/sounds';

export async function playRestTimerCompletionCueAsync(key: string) {
  return await restCompleted(key) ? 'local' as const : 'unavailable' as const;
}
