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
  key: z.string().regex(/^[a-z0-9-]{2,60}$/).describe('Stable key like "left-knee"; reuse one to update it'),
  kind: z.enum(['fact', 'preference', 'coaching_style', 'observation', 'commitment', 'health']),
  text: z.string().min(3).max(400),
  evidence: z.string().max(300).optional().describe('What it rests on, e.g. "said so on Oct 12", "4 of the last 5 sessions"'),
  source: z.enum(['user', 'inferred']).describe('user: they said or wrote it (pasted notes too); inferred: you concluded it'),
  confidence: z.number().min(0).max(1).optional(),
  due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('commitment: day it is due'),
  until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Last day a temporary state holds (a trip, a cold)'),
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
    description: 'Save or update what would change how you coach them next time: a fact, a preference, how they like to be coached beyond their settings (coaching_style), a pattern you noticed (observation), a promise (commitment, with due), an injury or health issue (health). Never small talk.',
    schema: z.object({ notes: z.array(noteSchema).min(1).max(MAX_NOTES_PER_TURN) }),
  });

  const forget = tool(({ key, reason, past }) => {
    record.effects.retire.push({ key, reason, past });
    record.effects.notes = record.effects.notes.filter(note => note.key !== key);
    return past ? `Will keep "${key}" as history with your reply.` : `Will remove "${key}" with your reply.`;
  }, {
    name: 'forget',
    description: 'Take a note out of what you carry every day. past: true when it was true and is now history (a healed injury, a dropped routine; still recallable); false when it was wrong or they asked you to forget it.',
    schema: z.object({ key: z.string(), reason: z.string().max(200), past: z.boolean() }),
  });

  const recall = memory ? [tool(input => safely(() => memory.recall(input)), {
    name: 'recall',
    description: 'Look back: notes that used to be true (old injuries, past routines, finished goals), closed questions with their conclusion, explanations you ruled out, and your journal of earlier days. Search by words, or read a date range.',
    schema: z.object({
      query: z.string().max(120).optional(),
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
    description: 'Your scratchpad for a topic that runs over several messages: the topic, what is settled (at most 6), what is still to ask (at most 3). You see it each turn; a list you pass replaces the current one. topicChanged: true clears it and its mounted skills when the subject shifts. Not memory (use remember). Skip for one-off questions.',
    schema: z.object({
      topic: z.string().max(200).nullable().optional(),
      topicChanged: z.boolean().optional(),
      established: z.array(z.string().max(400)).max(12).optional(),
      openQuestions: z.array(z.string().max(400)).max(6).optional(),
      dropSkills: z.array(z.string()).max(6).optional().describe('Mounted skills that no longer fit'),
    }),
  });
}
