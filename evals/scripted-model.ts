import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { ChatResult } from '@langchain/core/outputs';
import type { CoachModels } from '../reed-engine';
import { THINKING_VOICE_MODEL, VOICE_MODEL } from '../reed-engine/models/roles';

// Models that answer from a script, for `--dry-run`: the whole harness and the real coach turn
// run end to end (context, steering, bubbles, checks, report) with no network and no key. What
// they say is fixed, so a dry run checks the plumbing, never the coaching.

class ScriptedModel extends BaseChatModel {
  private step = 0;
  /** Answers in turn, then repeats the last. `modelName` is what the transcript records. */
  constructor(private readonly replies: Array<string | AIMessage>, private readonly modelName = 'scripted') {
    super({});
  }
  _llmType() {
    return 'scripted';
  }
  override invocationParams() {
    return { model: this.modelName };
  }
  override bindTools() {
    return this as never;
  }
  async _generate(_messages: BaseMessage[]): Promise<ChatResult> {
    const next = this.replies[Math.min(this.step++, this.replies.length - 1)];
    const message = typeof next === 'string' ? new AIMessage(next) : next;
    return { generations: [{ text: typeof message.content === 'string' ? message.content : '', message }] };
  }
}

/** The thinker hands over a fixed brief without tools; the voice always answers in two bubbles. */
export const SCRIPTED_VOICE_REPLY = 'Got it.\n---\nHere is the plan for today.';
/** What the Thinking voice says, so a dry run can tell which voice wrote the reply. */
export const SCRIPTED_THINKING_VOICE_REPLY = 'Thought it through.\n---\nHere is the plan for today.';

/**
 * Fast and Thinking sets, each voice named after the model it stands in for. With `escalate`, the
 * Fast thinker calls think_harder on its first round of every turn, as it would for a hard question.
 * With `loadKit`, it loads that kit with load_tools, calls the kit's first tool, then briefs.
 */
export function scriptedModels(options: { escalate?: boolean; loadKit?: { kit: string; tool: string } } = {}): CoachModels {
  const BRIEF = 'They asked something; answer briefly from what you know.';
  const pair = (model: ScriptedModel, name = 'scripted') => ({ primary: { model: name, instance: model } });
  const brief = () => pair(new ScriptedModel([BRIEF]));
  const call = (name: string, args: Record<string, unknown>) => new AIMessage({ content: '', tool_calls: [{ id: `${name}-${Math.random()}`, name, args, type: 'tool_call' }] });
  const loading = (kit: { kit: string; tool: string }) => pair(new ScriptedModel([call('load_tools', { names: [kit.kit] }), call(kit.tool, {}), BRIEF]));
  const thinker = options.escalate
    ? pair(new EscalatingThinker(BRIEF))
    : options.loadKit ? loading(options.loadKit) : brief();
  return {
    thinker, analyst: brief(), researcher: brief(),
    voice: pair(new ScriptedModel([SCRIPTED_VOICE_REPLY], VOICE_MODEL), VOICE_MODEL),
    thinking: { thinker: options.loadKit ? loading(options.loadKit) : brief(), analyst: brief(), researcher: brief(), voice: pair(new ScriptedModel([SCRIPTED_THINKING_VOICE_REPLY], THINKING_VOICE_MODEL), THINKING_VOICE_MODEL) },
  };
}

/** Calls think_harder whenever it is asked (only the first round of a turn runs on it). */
class EscalatingThinker extends ScriptedModel {
  constructor(brief: string) {
    super([brief]);
  }
  override async _generate(): Promise<ChatResult> {
    const message = new AIMessage({ content: '', tool_calls: [{ id: `think_harder-${Math.random()}`, name: 'think_harder', args: { reason: 'a hard question' }, type: 'tool_call' }] });
    return { generations: [{ text: '', message }] };
  }
}
