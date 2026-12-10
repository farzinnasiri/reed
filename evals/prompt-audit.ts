import { createRequire } from 'node:module';
import { convertToOpenAITool } from '@langchain/core/utils/function_calling';
import type { StructuredToolInterface } from '@langchain/core/tools';
import { Escalation } from '../reed-engine/agents/escalation';
import { analystSubagent, researcherSubagent } from '../reed-engine/agents/subagents';
import { composeSystemPrompt, subagentMiddleware, thinkingTools, toLangChainHistory, textOf } from '../reed-engine/agents/thinker';
import { REED_SKILLS, skillsIndex } from '../reed-engine/agents/skills';
import { createChatModel } from '../reed-engine/models/provider';
import { agreementSection } from '../reed-engine/prompts/agreement';
import { renderMemory, renderMoment, renderPerson, withMoment } from '../reed-engine/prompts/context';
import { soulSection, thinkerPrompt, voicePrompt, voiceTask } from '../reed-engine/prompts/roles';
import { TurnRecord } from '../reed-engine/tools/presentation';
import { coachTools } from '../reed-engine/turns/coach-turn';
import { WORD_BUDGET } from '../reed-engine/agents/voice';
import { loadPersonaBackend } from './backend';
import { PERSONAS } from './personas';
import { evalContext, evalPorts } from './ports';
import type { PersonaKey } from './types';

// pnpm run evals:audit
// Token counts per prompt section for the first thinker call and the voice call of a Fast chat
// turn (think_harder included), for each persona at its default moment. No model calls. Counts use the o200k tokenizer, which
// is OpenAI's; Gemini's counts differ by a few percent, so compare sections, not providers.

const requireFromCore = createRequire(require.resolve('@langchain/core/package.json'));
const { Tiktoken } = requireFromCore('js-tiktoken/lite') as { Tiktoken: new (ranks: unknown) => { encode(text: string): number[] } };
const ranks = requireFromCore('js-tiktoken/ranks/o200k_base') as { default?: unknown };
const encoder = new Tiktoken(ranks.default ?? ranks);
export const countTokens = (text: string) => encoder.encode(text).length;

type Section = { name: string; tokens: number };

function toolSchemaTokens(tools: StructuredToolInterface[]) {
  return tools.map(tool => ({ name: tool.name, tokens: countTokens(JSON.stringify(convertToOpenAITool(tool))) }));
}

export async function auditPersona(key: PersonaKey) {
  const persona = PERSONAS[key];
  const backend = await loadPersonaBackend(persona, persona.now);
  const context = await evalContext(backend, {}, persona.now);
  const ports = evalPorts(backend, persona.now);
  // A Fast turn offers think_harder; the escalation target is never used here.
  const unused = { primary: { model: 'x', instance: fakeModel() } };
  const escalation = new Escalation({ thinker: unused, analyst: unused, researcher: unused, limits: { modelCalls: 1, toolCalls: 1, timeoutMs: 1 }, deadlineAt: 0 });
  const tools = thinkingTools(coachTools({ surface: 'chat', context, ports, record: new TurnRecord(), reactionAllowed: true, escalation }));
  const person = renderPerson(context);
  const role = thinkerPrompt({ surface: 'chat', uiPrompt: null, canThinkHarder: true }).slice(soulSection().length);
  const message = 'How did my week go?';
  const subagents = [analystSubagent(ports.data, { primary: { model: 'x', instance: fakeModel() } }, Date.now() + 1), researcherSubagent({ primary: { model: 'x', instance: fakeModel() } }, Date.now() + 1)];
  const task = subagentMiddleware(fakeModel(), subagents).tools ?? [];
  const history = toLangChainHistory(context.recentMessages, context.person.timeZone).map(item => textOf(item.content)).join('\n');
  const memory = renderMemory(context.memory);
  const agreement = agreementSection(context.agreement);
  const thinker: Section[] = [
    { name: 'soul', tokens: countTokens(soulSection()) },
    { name: 'thinker role and rules', tokens: countTokens(role) },
    { name: 'skills index', tokens: countTokens(skillsIndex(REED_SKILLS)) },
    { name: 'person: agreement', tokens: countTokens(agreement) },
    { name: 'person: memory (picture, notes, journeys, journal)', tokens: countTokens(memory) },
    { name: 'person: rest (name, profile, commitments)', tokens: countTokens(person) - countTokens(agreement) - countTokens(memory) },
    { name: 'tool schemas', tokens: toolSchemaTokens([...tools, ...(task as StructuredToolInterface[])]).reduce((sum, tool) => sum + tool.tokens, 0) },
    { name: 'history', tokens: countTokens(history) },
    { name: 'moment and message', tokens: countTokens(withMoment(context, message)) },
  ];
  const brief = 'Their week: 3 sessions (Mon, Wed, Sat), 41 sets, squat top set 100 kg x 5. Recommend keeping Saturday. Ask if Friday works.';
  // The voice's view of the person leaves out the questions under investigation (coach-turn.ts).
  const voicePerson = renderPerson(context, { questions: false });
  const voiceSystem = voicePrompt({ surface: 'chat', person: voicePerson, wordBudget: WORD_BUDGET.chat });
  const voice: Section[] = [
    { name: 'soul', tokens: countTokens(soulSection()) },
    { name: 'voice role and rules', tokens: countTokens(voiceSystem) - countTokens(soulSection()) - countTokens(voicePerson) },
    { name: 'person', tokens: countTokens(voicePerson) },
    { name: 'history', tokens: countTokens(history) },
    { name: 'task (moment, message, brief)', tokens: countTokens(voiceTask({ moment: renderMoment(context), message, brief, attachments: [] })) },
  ];
  return {
    persona: key,
    thinker,
    voice,
    tools: toolSchemaTokens([...tools, ...(task as StructuredToolInterface[])]).sort((a, b) => b.tokens - a.tokens),
    thinkerSystemTokens: countTokens(composeSystemPrompt(thinkerPrompt({ surface: 'chat', uiPrompt: null, canThinkHarder: true }), person)),
  };
}

function fakeModel() {
  // A model is needed only to build the subagent tool's description; it is never called.
  return createChatModel({ model: 'scripted', instance: { bindTools: () => ({}) } as never });
}

function print(title: string, sections: Section[]) {
  const total = sections.reduce((sum, section) => sum + section.tokens, 0);
  console.log(`\n${title}: ${total} tokens`);
  for (const section of sections) console.log(`  ${section.name.padEnd(52)} ${String(section.tokens).padStart(6)}  ${((section.tokens / total) * 100).toFixed(0).padStart(3)}%`);
}

async function main() {
  for (const key of Object.keys(PERSONAS) as PersonaKey[]) {
    const audit = await auditPersona(key);
    console.log(`\n=== ${key} (thinker system prompt ${audit.thinkerSystemTokens} tokens) ===`);
    print('First thinker call', audit.thinker);
    print('Voice call', audit.voice);
    console.log('\n  Largest tool schemas:', audit.tools.slice(0, 8).map(tool => `${tool.name} ${tool.tokens}`).join(', '));
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
