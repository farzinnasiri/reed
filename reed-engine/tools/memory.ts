import { tool } from '@langchain/core/tools';
import { z } from 'zod/v4';
import type { MemoryPort } from '../core/ports';
import { safely } from './data';
import type { TurnRecord } from './presentation';

// Reed writes down what matters about the person as notes. Each note has a stable key so it is
// updated instead of duplicated, says where it came from, and how sure Reed is. Notes are saved
// with the reply, so a turn that fails leaves memory as it was.

const MAX_NOTES_PER_TURN = 40;

const noteSchema = z.object({
  key: z.string().regex(/^[a-z0-9-]{2,60}$/).describe('Stable kebab-case key, e.g. "left-knee", "push-style", "morning-sessions". Reuse an existing key to update that note.'),
  kind: z.enum(['fact', 'preference', 'coaching_style', 'observation', 'commitment', 'health']),
  text: z.string().min(3).max(400).describe('The note in plain words, written about the person'),
  evidence: z.string().max(300).optional().describe('What it is based on, e.g. "said so on Oct 12", "4 of the last 5 sessions", "from their ChatGPT notes"'),
  source: z.enum(['user', 'inferred']).describe('user: they said or wrote it themselves (including notes they pasted from elsewhere). inferred: you concluded it'),
  confidence: z.number().min(0).max(1).optional(),
  due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('For commitments: the local day it is due'),
  until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('For things that only hold for a while (a trip, an exam week, a cold): the last local day it holds'),
});

export function memoryTools(record: TurnRecord, memory?: MemoryPort) {
  const remember = tool(({ notes }) => {
    const room = MAX_NOTES_PER_TURN - record.effects.notes.length;
    const kept = notes.slice(0, Math.max(0, room));
    for (const note of kept) {
      const existing = record.effects.notes.findIndex(draft => draft.key === note.key);
      const draft = {
        key: note.key,
        kind: note.kind,
        text: note.text,
        evidence: note.evidence,
        source: note.source,
        confidence: note.confidence ?? (note.source === 'user' ? 0.9 : 0.6),
        ...(note.due ? { dueOn: note.due } : {}),
        ...(note.until ? { until: note.until } : {}),
      };
      if (existing >= 0) record.effects.notes[existing] = draft;
      else record.effects.notes.push(draft);
    }
    const dropped = notes.length - kept.length;
    return `Will save ${kept.map(note => `"${note.key}"`).join(', ') || 'nothing'} with your reply.${dropped ? ` ${dropped} not kept: at most ${MAX_NOTES_PER_TURN} notes per turn.` : ''}`;
  }, {
    name: 'remember',
    description: [
      'Save or update things worth knowing about the person next time, one or many at once: a fact they told you, a preference,',
      'nuances of how they like to be coached that their settings don\'t cover (kind coaching_style; for push, language, depth, warmth and check-ins use suggest_coaching_change instead),',
      'a pattern you noticed (observation), a promise they made (commitment, with a due day), or an injury or health issue (health).',
      'Only save what would change how you coach. Do not save small talk.',
    ].join(' '),
    schema: z.object({ notes: z.array(noteSchema).min(1).max(MAX_NOTES_PER_TURN) }),
  });

  const forget = tool(({ key, reason, past }) => {
    record.effects.retire.push({ key, reason, past });
    record.effects.notes = record.effects.notes.filter(note => note.key !== key);
    return past ? `Will keep "${key}" as history with your reply.` : `Will remove "${key}" with your reply.`;
  }, {
    name: 'forget',
    description: 'Take a note out of what you carry every day. past: true when it was true and is part of their story (an injury that healed, a routine they dropped, a goal that ended); you can still recall it. past: false when it was wrong or they asked you to forget it.',
    schema: z.object({ key: z.string(), reason: z.string().max(200), past: z.boolean() }),
  });

  const recall = memory ? [tool(input => safely(() => memory.recall(input)), {
    name: 'recall',
    description: 'Look back: notes about things that used to be true (old injuries, past routines, finished goals) and your journal of earlier days with them. Search by words, or give a date range (YYYY-MM-DD) to read those days.',
    schema: z.object({
      query: z.string().max(120).optional().describe('Words to search for, e.g. "knee", "half marathon"'),
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    }),
  })] : [];

  return [remember, forget, ...recall];
}

/** The conversation's scratchpad. Only replies to the person carry it forward, so only they get it. */
export function contextTool(record: TurnRecord) {
  return tool(({ topic, topicChanged, established, openQuestions, dropSkills }) => {
    const current = record.effects.activeContextUpdate ?? {};
    record.effects.activeContextUpdate = {
      ...current,
      ...(topic !== undefined ? { topic } : {}),
      ...(topicChanged || current.topicChanged ? { topicChanged: true } : {}),
      ...(established ? { established } : {}),
      ...(openQuestions ? { openQuestions } : {}),
      ...(dropSkills ? { dropSkills: [...new Set([...(current.dropSkills ?? []), ...dropSkills])] } : {}),
    };
    return 'Your scratchpad will be updated with your reply.';
  }, {
    name: 'update_context',
    description: [
      'Your scratchpad for a topic that runs over several messages (planning a trip block, working through a niggle): the topic, what is settled, what you still need to ask.',
      'You see it at the top of each turn until the topic changes. Each list you pass replaces the current one; leave a field out to keep it.',
      'When the subject shifts, pass topicChanged: true (with the new topic, if any) to clear it and the skills mounted for the old topic.',
      'Not memory: save lasting facts with remember. Skip it for one-off questions.',
    ].join(' '),
    schema: z.object({
      topic: z.string().max(200).nullable().optional().describe('What you and they are working through, in a few words; null clears it'),
      topicChanged: z.boolean().optional().describe('True when the conversation moved to a different subject'),
      established: z.array(z.string().max(400)).max(12).optional().describe('Short bullets of what is settled so far (at most 6 kept)'),
      openQuestions: z.array(z.string().max(400)).max(6).optional().describe('What you still need to ask or check (at most 3 kept)'),
      dropSkills: z.array(z.string()).max(6).optional().describe('Mounted skills that no longer fit'),
    }),
  });
}
