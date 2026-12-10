import { renderActiveContext, type OpenSkill } from '../active-context';
import { REED_SKILLS, type SkillDoc } from '../agents/skills';
import { formatCommitmentsForPrompt } from '../commitments';
import { formatQuestionsForPrompt } from '../questions';
import type { MemoryNote, PersonMemory, TurnContext } from '../core/types';
import { agreementSection } from './agreement';

// Renders the facts of a turn as plain text, in two parts, ordered for prompt caching:
// - the person: who they are, how they want to be coached, what Reed knows. Changes a few
//   times a day at most, so it sits in the system prompt behind the soul and caches.
// - the moment: the time, the gap since they last spoke, rhythm and state, what the app shows. Changes
//   every turn, so it goes at the very end, in the last message.

const KIND_ORDER: MemoryNote['kind'][] = ['coaching_style', 'health', 'commitment', 'preference', 'fact', 'observation'];
const KIND_LABEL: Record<MemoryNote['kind'], string> = {
  coaching_style: 'How they want to be coached',
  health: 'Health and injuries',
  commitment: 'Things they committed to',
  preference: 'Preferences',
  fact: 'Facts',
  observation: 'Patterns you noticed',
};

function formatLocalDateTime(timestamp: number, timeZone: string) {
  return new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeStyle: 'short', timeZone }).format(new Date(timestamp));
}

function isoLocalDate(timestamp: number, timeZone: string) {
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(new Date(timestamp));
}

function localHour(timestamp: number, timeZone: string) {
  return Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone }).format(new Date(timestamp)));
}

function partOfDay(hour: number) {
  if (hour < 5) return 'the middle of the night';
  if (hour < 9) return 'early morning';
  if (hour < 12) return 'morning';
  if (hour < 14) return 'midday';
  if (hour < 18) return 'afternoon';
  if (hour < 22) return 'evening';
  return 'late evening';
}

function formatAgo(ms: number) {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h`;
  const days = Math.round(hours / 24);
  if (days < 21) return `${days} days`;
  const weeks = Math.round(days / 7);
  return weeks < 9 ? `${weeks} weeks` : `${Math.round(days / 30)} months`;
}

function noteLine(note: MemoryNote) {
  const meta = [
    note.editedByPerson ? 'written by them' : note.source === 'user' ? 'they said' : note.source === 'onboarding' ? 'onboarding' : `inferred, ${Math.round(note.confidence * 100)}% sure`,
    note.asOf ? `as of ${note.asOf}` : null,
    note.dueOn ? `due ${note.dueOn}` : null,
    note.until ? `until ${note.until}` : null,
    note.evidence ? `evidence: ${note.evidence}` : null,
  ].filter(Boolean).join('; ');
  return `- [${note.key}] ${note.text} (${meta})`;
}

/**
 * What Reed carries about them. `questions: false` leaves out the questions he is working out:
 * the voice writes one clear call from the thinker's brief, not the whole search.
 */
export function renderMemory(memory: PersonMemory, options: { questions?: boolean } = {}) {
  const lines: string[] = ['## What you know about them'];
  if (memory.mentalModel?.trim()) {
    lines.push(`Your picture of them (revision ${memory.mentalModelRevisions}${memory.mentalModelUpdatedOn ? `, updated ${memory.mentalModelUpdatedOn}` : ''}):`, memory.mentalModel.trim());
  } else {
    lines.push('You don\'t have a picture of them yet. You\'re still getting to know them.');
  }

  const notes = memory.notes;
  for (const kind of KIND_ORDER) {
    const group = notes.filter(note => note.kind === kind);
    if (!group.length) continue;
    lines.push('', `${KIND_LABEL[kind]}:`);
    for (const note of group) lines.push(noteLine(note));
  }
  if (memory.pastNoteCount) {
    lines.push('', `You also have ${memory.pastNoteCount} older notes about things that used to be true (past injuries, old routines, finished goals). Use recall when the history might matter.`);
  }
  const questions = options.questions === false ? '' : formatQuestionsForPrompt(memory.questions ?? []);
  if (questions) lines.push('', questions);

  const journeys = memory.journeys.filter(journey => journey.status !== 'archived' && journey.strength >= 0.4).slice(0, 8);
  if (journeys.length) {
    lines.push('', 'Threads running through their training:');
    for (const journey of journeys) lines.push(`- ${journey.title} (${journey.status}${journey.proposedStatus ? `; you think it may be becoming ${journey.proposedStatus}, not confirmed by them` : ''}): ${journey.summary}`);
  }
  const own = memory.inTheirWords;
  if (own && Object.values(own).some(Boolean)) {
    lines.push('', 'What they wrote about themselves:');
    if (own.values) lines.push(`- What matters to them: ${own.values}`);
    if (own.howToTalk) lines.push(`- How to talk to them: ${own.howToTalk}`);
    if (own.constraints) lines.push(`- Constraints: ${own.constraints}`);
    if (own.levers) lines.push(`- What moves them: ${own.levers}`);
  }
  if (memory.journal.length) {
    lines.push('', 'Your journal of recent days with them (older days: use recall):');
    for (const entry of memory.journal) lines.push(`- ${entry.day} (${entry.weekday}): ${entry.text}`);
  }
  return lines.join('\n');
}

/**
 * Who they are and what you know. Stable across a day of turns: commitments are counted against
 * their local day (not the minute), so the cached prefix changes only when they or the day do.
 */
export function renderPerson(context: Pick<TurnContext, 'now' | 'person' | 'memory' | 'agreement'>, options: { questions?: boolean } = {}) {
  const { person } = context;
  const commitments = formatCommitmentsForPrompt(context.memory.commitments ?? [], isoLocalDate(context.now, person.timeZone));
  return [
    '# The person',
    `Their name: ${person.displayName?.trim() || 'unknown'}. They live in the ${person.timeZone} time zone.`,
    person.trainingProfile ? `From onboarding and their profile: ${person.trainingProfile}` : 'They haven\'t told you much about their training yet.',
    '',
    agreementSection(context.agreement),
    '',
    renderMemory(context.memory, options),
    ...(commitments ? ['', commitments] : []),
  ].join('\n');
}

/** The facts of right now. Changes every turn, so it goes last. */
export function renderMoment(context: TurnContext) {
  const { now, person } = context;
  const zone = person.timeZone;
  const lines = [
    '# Right now',
    `It is ${formatLocalDateTime(now, zone)} for them, ${partOfDay(localHour(now, zone))}. Today is ${isoLocalDate(now, zone)}; use this for date ranges.`,
    continuity(context),
  ];
  const where = [...context.momentum, ...context.state];
  if (where.length) lines.push('', 'Their training rhythm and state (from their logs, what they told you and their weigh-ins):', ...where.map(line => `- ${line}`));
  lines.push('', `App right now: ${context.appState}`);
  if (context.timeline.length) {
    lines.push('Recent app activity:');
    for (const event of context.timeline.slice(-12)) lines.push(`- ${formatAgo(now - event.at)} ago: ${event.summary}`);
  }
  if (context.workoutContext) lines.push('', `They're writing from inside a workout: ${context.workoutContext}`);
  if (context.images.length) {
    lines.push('', 'Photos on this message (read by a vision model; treat as a description, not certainty; use look_again for a specific question):');
    for (const image of context.images) lines.push(`- Photo ${image.index + 1}${image.id ? ` [${image.id}]` : ''}${image.ok ? '' : ' (could not be read clearly)'}: ${image.narrative}`);
    if (context.images.some(image => image.kind === 'body' || image.kind === 'injury')) lines.push('A photo of their body or an injury: remember only that they sent it and what they asked, unless how they look is a goal they set. Never comment on attractiveness.');
  }
  const sessions = context.widgetChoices.sessions;
  if (sessions.length) lines.push('', `Recent ended workout ids, newest first (for show_widget): ${sessions.map(session => `${session.sessionId} (${isoLocalDate(session.endedAt, zone)})`).join(', ')}`);
  if (context.widgetChoices.presets.length) lines.push(`Quick-log presets (for show_widget): ${context.widgetChoices.presets.map(preset => `${preset.key} = ${preset.label}`).join(', ')}`);
  if (context.olderReactions.length) {
    lines.push('', 'Reactions they left lately on older messages of yours:');
    for (const item of context.olderReactions.slice(0, 8)) lines.push(`- ${item.reaction} on "${item.excerpt}"`);
  }
  return lines.join('\n');
}

/** How an open skill is introduced in the last message: why it is there, and that it needs no read_skill. */
function skillHeader(skill: OpenSkill) {
  switch (skill.why) {
    case 'hot': return `## Skill still open: ${skill.name}\nYou have been using this in this conversation; no need to call read_skill for it again. Open a different skill only if the situation calls for one.`;
    case 'routed': return `## Skill opened for this message: ${skill.name}\nTheir words point to this one, so it is open already; no need to call read_skill for it. It is a hint: if it doesn't fit what they mean, set it aside.`;
    case 'question': return `## Skill open for your question [${skill.about}]: ${skill.name}\nThis message touches a question you are working out, and this is the know-how you used on it.`;
    case 'commitment': return `## Skill open for their commitment "${skill.about}": ${skill.name}\nThis message touches a commitment that is running.`;
  }
}

/** The open skills, each with its full body, most relevant first. */
export function renderOpenSkills(open: readonly OpenSkill[], skills: readonly SkillDoc[] = REED_SKILLS) {
  return open.flatMap(skill => {
    const doc = skills.find(item => item.name === skill.name);
    return doc ? [`${skillHeader(skill)}\n\n${doc.content.trim()}`] : [];
  });
}

/**
 * The last message of a turn: the conversation's active context (when there is one), the skills
 * open for this turn (reed-engine/skill-lifecycle.ts), the moment, then what they said (or the
 * task, when nobody spoke). The scratchpad and the skills go here rather than in the system prompt,
 * so the cached prefix stays the same across turns.
 */
export function withMoment(context: TurnContext, message: string, label = 'Their message', open: readonly OpenSkill[] = []) {
  const active = renderActiveContext(context.activeContext, context.now);
  return [active, ...renderOpenSkills(open), renderMoment(context), `# ${label}\n${message}`].filter(Boolean).join('\n\n');
}

function continuity(context: TurnContext) {
  if (context.lastMessageAt === null) return 'This is the first time they\'re talking to you. Don\'t act as if you\'ve spoken before.';
  const zone = context.person.timeZone;
  const gap = formatAgo(context.now - context.lastMessageAt);
  const when = `${formatLocalDateTime(context.lastMessageAt, zone)}`;
  if (context.reentry === 'hot') return `You're in the middle of a conversation (last message ${gap} ago).`;
  if (context.reentry === 'warm') return `They're coming back after ${gap}. Pick up naturally.`;
  return `The last time you talked was ${when}, ${gap} ago. They may not remember the details; don't assume they do.`;
}
