import { ToolMessage } from '@langchain/core/messages';
import { createMiddleware } from 'langchain';

// Two small jobs around every tool call in a thinking loop:
// - tell the turn which tool is starting, so the person sees an honest "looking at your squat"
//   instead of a generic spinner;
// - answer an exact repeat of a read with a pointer instead of the same output again. The first
//   result is still in the conversation, and repeating a 2–10k-token result makes every later
//   round of the turn pay for it twice.

/** Tools that only read. Repeating one with the same arguments returns what it returned before. */
export const READ_ONLY_TOOLS = new Set([
  'training_summary', 'list_sessions', 'get_session', 'list_sets', 'analyze_training', 'exercise_history',
  'bodyweight_trend', 'training_goals', 'search_exercises', 'calculate', 'planning_options', 'workout_options',
  'recall', 'read_skill',
]);

export const REPEATED_READ = 'Same call as earlier in this turn: its result is above. Use it from there.';

export function toolGuardMiddleware(onToolStart?: (name: string, args: Record<string, unknown>) => void) {
  const seen = new Set<string>();
  return createMiddleware({
    name: 'ReedToolGuard',
    wrapToolCall: async (request, handler) => {
      const { name, args, id } = request.toolCall;
      const input = (args ?? {}) as Record<string, unknown>;
      if (READ_ONLY_TOOLS.has(name)) {
        const key = `${name}:${stableJson(input)}`;
        if (seen.has(key)) return new ToolMessage({ content: REPEATED_READ, tool_call_id: id ?? '', name });
        seen.add(key);
      }
      onToolStart?.(name, input);
      return await handler(request);
    },
  });
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
