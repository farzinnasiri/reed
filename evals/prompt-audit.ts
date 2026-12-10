import { createRequire } from 'node:module';
import { convertToOpenAITool } from '@langchain/core/utils/function_calling';
import type { StructuredToolInterface } from '@langchain/core/tools';
import { Escalation } from '../reed-engine/agents/escalation';
import { analystSubagent, researcherSubagent } from '../reed-engine/agents/subagents';
import { composeSystemPrompt, subagentMiddleware, thinkingTools, toLangChainHistory, textOf } from '../reed-engine/agents/thinker';
import { MAX_OPEN_SKILLS, SKILL_TOKEN_BUDGET, skillTokens } from '../reed-engine/active-context';
import { REED_SKILLS, skillsIndex } from '../reed-engine/agents/skills';
import { routeSkills } from '../reed-engine/agents/skill-route';
import { KITS, kitOf, kitsForTurn, loadToolsTool, surfaceKits, type KitName } from '../reed-engine/agents/tool-kits';
import { createChatModel } from '../reed-engine/models/provider';
import { agreementSection } from '../reed-engine/prompts/agreement';
import { renderMemory, renderMoment, renderPerson, withMoment } from '../reed-engine/prompts/context';
import { soulSection, thinkerPrompt, voicePrompt, voiceTask } from '../reed-engine/prompts/roles';
import { TurnRecord } from '../reed-engine/tools/presentation';
import { coachTools, type CoachSurface } from '../reed-engine/turns/coach-turn';
import { WORD_BUDGET } from '../reed-engine/agents/voice';
import { loadPersonaBackend } from './backend';
import { PERSONAS } from './personas';
import { evalContext, evalPorts } from './ports';
import type { PersonaKey } from './types';

// pnpm run evals:audit
// Token counts per prompt section for the first thinker call and the voice call of a Fast chat
// turn (think_harder included), for each persona at its default moment; then, per surface, the
// core tools every call carries, each tool kit, and the tools the first call of a typical
// message carries. No model calls. Counts use the o200k tokenizer, which is OpenAI's; Gemini's
// counts differ by a few percent, so compare sections, not providers. Tool schemas are counted as
// the JSON LangChain sends, which overstates each tool's fixed overhead a little against what
// the provider renders; billed numbers come from a live run's report.

const requireFromCore = createRequire(require.resolve('@langchain/core/package.json'));
const { Tiktoken } = requireFromCore('js-tiktoken/lite') as { Tiktoken: new (ranks: unknown) => { encode(text: string): number[] } };
const ranks = requireFromCore('js-tiktoken/ranks/o200k_base') as { default?: unknown };
const encoder = new Tiktoken(ranks.default ?? ranks);
export const countTokens = (text: string) => encoder.encode(text).length;

type Section = { name: string; tokens: number };
type ToolSize = { name: string; tokens: number };

function toolSchemaTokens(tools: StructuredToolInterface[]): ToolSize[] {
  return tools.map(tool => ({ name: tool.name, tokens: countTokens(JSON.stringify(convertToOpenAITool(tool))) }));
}

const sum = (tools: ToolSize[]) => tools.reduce((total, tool) => total + tool.tokens, 0);

/** A plain message for each surface: what most turns there look like. */
export const TYPICAL_MESSAGE: Record<CoachSurface, string> = {
  chat: 'How did my week go?',
  workout: 'Shoulder feels a bit off on these presses. Keep going?',
  intake: 'Here are my notes from my old coach.',
};

/** Everything a turn on this surface could use, and what its first call carries for `message`. */
async function surfaceTools(key: PersonaKey, surface: CoachSurface, message = TYPICAL_MESSAGE[surface]) {
  const persona = PERSONAS[key];
  const backend = await loadPersonaBackend(persona, persona.now);
  const context = await evalContext(backend, {}, persona.now);
  const ports = evalPorts(backend, persona.now);
  // A Fast turn offers think_harder; the escalation target is never used here.
  const unused = { primary: { model: 'x', instance: fakeModel() } };
  const escalation = new Escalation({ thinker: unused, analyst: unused, researcher: unused, limits: { modelCalls: 1, toolCalls: 1, timeoutMs: 1 }, deadlineAt: 0 });
  const skills = new Set(REED_SKILLS.map(skill => skill.name));
  const routed = surface === 'intake' ? [] : routeSkills(message, skills);
  const kits = kitsForTurn({ surface, message, hasImages: false, openSkills: routed, sticky: [] });
  const subagents = surface === 'workout' ? [] : [analystSubagent(ports.data, unused, Date.now() + 1), researcherSubagent(unused, Date.now() + 1)];
  const task = subagents.length ? (subagentMiddleware(fakeModel(), subagents).tools ?? []) as StructuredToolInterface[] : [];
  const all = [...thinkingTools(coachTools({ surface, context, ports, record: new TurnRecord(), reactionAllowed: true, escalation })), loadToolsTool(kits), ...task];
  const sizes = toolSchemaTokens(all);
  const onSurface = new Set(surfaceKits(surface).available);
  const kitSizes = Object.fromEntries([...onSurface].map(kit => [kit, sizes.filter(tool => kitOf(tool.name) === kit)])) as Partial<Record<KitName, ToolSize[]>>;
  const core = sizes.filter(tool => !kitOf(tool.name) || !onSurface.has(kitOf(tool.name)!));
  const firstCall = kits.arrange(sizes.filter(tool => kits.visible(tool.name)));
  return { context, kits, routed, all: sizes, core, kitSizes, firstCall, everyToolButLoadTools: sizes.filter(tool => tool.name !== 'load_tools') };
}

export async function auditPersona(key: PersonaKey) {
  const surface = await surfaceTools(key, 'chat');
  const { context } = surface;
  const person = renderPerson(context);
  const role = thinkerPrompt({ surface: 'chat', uiPrompt: null, canThinkHarder: true }).slice(soulSection().length);
  const message = TYPICAL_MESSAGE.chat;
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
    { name: `tool schemas (${surface.firstCall.length} tools: core${surface.kits.start.length ? ` + ${surface.kits.start.join(', ')}` : ''})`, tokens: sum(surface.firstCall) },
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
    tools: [...surface.all].sort((a, b) => b.tokens - a.tokens),
    /** Every tool in one call, as before kits (load_tools aside). */
    allToolsTokens: sum(surface.everyToolButLoadTools),
    thinkerSystemTokens: countTokens(composeSystemPrompt(thinkerPrompt({ surface: 'chat', uiPrompt: null, canThinkHarder: true }), person)),
  };
}

/** Core and kit sizes on each surface, and what the first call of a typical message there carries. */
export async function auditKits(key: PersonaKey) {
  const surfaces: CoachSurface[] = ['chat', 'workout', 'intake'];
  return await Promise.all(surfaces.map(async name => {
    const surface = await surfaceTools(key, name);
    return {
      surface: name,
      message: TYPICAL_MESSAGE[name],
      core: { tools: surface.core.length, tokens: sum(surface.core) },
      kits: Object.entries(surface.kitSizes).map(([kit, tools]) => ({ kit, tools: tools!.map(tool => tool.name), tokens: sum(tools!) })),
      firstCall: { tools: surface.firstCall.length, tokens: sum(surface.firstCall), kits: [...surface.kits.start] },
      allTools: { tools: surface.everyToolButLoadTools.length, tokens: sum(surface.everyToolButLoadTools) },
    };
  }));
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
    console.log(`\n  Tool kits (first call: core plus the kits chosen for the message; every tool at once was ${audit.allToolsTokens}):`);
    for (const surface of await auditKits(key)) {
      console.log(`  ${surface.surface.padEnd(8)} "${surface.message}"`);
      console.log(`    core ${surface.core.tools} tools ${surface.core.tokens}; ${surface.kits.map(kit => `${kit.kit} ${kit.tokens}`).join(', ')}`);
      console.log(`    first call ${surface.firstCall.tools} tools ${surface.firstCall.tokens}${surface.firstCall.kits.length ? ` (with ${surface.firstCall.kits.join(', ')})` : ''}; all ${surface.allTools.tools} tools ${surface.allTools.tokens}`);
    }
  }
  console.log(`\nKits: ${Object.entries(KITS).map(([kit, { tools }]) => `${kit} (${tools.join(', ')})`).join('; ')}`);
  // Open skills go in the last message, so each costs its whole length on every model call of a turn.
  const skills = REED_SKILLS.map(skill => ({ name: skill.name, tokens: countTokens(skill.content), estimate: skillTokens(skill) })).sort((a, b) => b.tokens - a.tokens);
  console.log(`\n=== Skills (open ones are added to the last message: at most ${MAX_OPEN_SKILLS}, about ${SKILL_TOKEN_BUDGET} tokens by the engine's estimate) ===`);
  for (const skill of skills) console.log(`  ${skill.name.padEnd(52)} ${String(skill.tokens).padStart(6)}  (estimate ${skill.estimate})`);
}

if (require.main === module) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
