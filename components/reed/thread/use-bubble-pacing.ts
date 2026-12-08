import { useEffect, useRef, useState } from 'react';
import { reedMotion } from '@/design/motion';
import { planBubbleReveals } from '@/domains/reed/reply-flow';
import type { ReedMessage } from '../reed.types';

type Pacing = {
  source: readonly ReedMessage[];
  ready: boolean;
  /** Every row this conversation has already shown or scheduled. */
  seen: ReadonlySet<string>;
  /** Later bubbles still waiting, with their delay from when they arrived. */
  waiting: ReadonlyMap<string, number>;
};

/**
 * A reply's later bubbles arrive in one write; this shows them one at a time, each after about
 * the time it takes to type it (`reedMotion.reply.bubblePause`). History, older pages and a
 * reload never wait: only rows that arrive after the first page has loaded do. While a bubble
 * waits, the reply still counts as being written.
 */
export function useBubblePacing(messages: ReedMessage[], ready: boolean) {
  const [pacing, setPacing] = useState<Pacing>(() => ({ source: messages, ready, seen: new Set(messages.map(message => message.id)), waiting: new Map() }));
  if (pacing.source !== messages || pacing.ready !== ready) {
    const reveals = ready && pacing.ready
      ? planBubbleReveals(messages, marksOf(messages), pacing.seen, reedMotion.reply.bubblePause)
      : [];
    const waiting = new Map(pacing.waiting);
    for (const reveal of reveals) waiting.set(reveal.id, reveal.delayMs);
    setPacing({ source: messages, ready, seen: new Set([...pacing.seen, ...messages.map(message => message.id)]), waiting });
  }

  // Each waiting bubble gets one timer, started when it is first scheduled and kept across later
  // arrivals; all of them stop when the conversation unmounts.
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const { waiting } = pacing;
  useEffect(() => {
    for (const [id, delayMs] of waiting) {
      if (timers.current.has(id)) continue;
      timers.current.set(id, setTimeout(() => setPacing(current => {
        const next = new Map(current.waiting);
        next.delete(id);
        return { ...current, waiting: next };
      }), delayMs));
    }
  }, [waiting]);
  useEffect(() => {
    const started = timers.current;
    return () => started.forEach(clearTimeout);
  }, []);

  const holding = waiting.size > 0;
  return { visible: holding ? messages.filter(message => !waiting.has(message.id)) : messages, holding };
}

function marksOf(messages: ReedMessage[]) {
  return new Map(messages.filter(message => message.continuesReply).map(message => [message.id, { continues: true, continued: Boolean(message.replyContinued) }]));
}
