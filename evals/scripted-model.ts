import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { ChatResult } from '@langchain/core/outputs';
import type { CoachModels } from '../reed-engine';

// Models that answer from a script, for `--dry-run`: the whole harness and the real coach turn
// run end to end (context, steering, bubbles, checks, report) with no network and no key. What
// they say is fixed, so a dry run checks the plumbing, never the coaching.

class ScriptedModel extends BaseChatModel {
  constructor(private readonly reply: string) {
    super({});
  }
  _llmType() {
    return 'scripted';
  }
  override bindTools() {
    return this as never;
  }
  async _generate(_messages: BaseMessage[]): Promise<ChatResult> {
    const message = new AIMessage(this.reply);
    return { generations: [{ text: this.reply, message }] };
  }
}

/** The thinker hands over a fixed brief without tools; the voice always answers in two bubbles. */
export const SCRIPTED_VOICE_REPLY = 'Got it.\n---\nHere is the plan for today.';

export function scriptedModels(): CoachModels {
  const pair = (reply: string) => ({ primary: { model: 'scripted', instance: new ScriptedModel(reply) } });
  const brief = pair('They asked something; answer briefly from what you know.');
  return { thinker: brief, analyst: brief, researcher: brief, voice: pair(SCRIPTED_VOICE_REPLY) };
}
