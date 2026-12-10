// How a reply looks to the person while Reed works on it and as it arrives (docs/state-machines.md
// §4). The server owns the stage; this file turns it into what the chat shows: an honest status
// line, a mascot glyph, and the pause before each later bubble of a reply.

/** The pending reply's stage. A pending row with no `replyStage` is still `received`. */
export type ReplyStage = 'received' | 'reading' | 'looking' | 'writing';

export type PendingReplyRow = { replyStage?: 'reading' | 'looking' | 'writing'; replyActivity?: string };

export function replyStageOf(row: PendingReplyRow): ReplyStage {
  return row.replyStage ?? 'received';
}

/**
 * The status line beside Reed while a reply is pending. Every word is true: "Looking at your
 * squat" comes from the tool that is actually running, and nothing estimates progress or time.
 * A reply running as Thinking (chosen, or escalated by Reed) says "Thinking it through" where a
 * Fast one says "Thinking"; escalating also shows it as the label of the step that asked for it.
 */
export function replyStageLabel(stage: ReplyStage, activity?: string | null, thinking = false): string {
  if (stage === 'looking') return activity?.trim() || (thinking ? 'Thinking it through' : 'Looking into it');
  if (stage === 'writing') return 'Writing';
  if (stage === 'reading') return thinking ? 'Thinking it through' : 'Thinking';
  return 'Reading';
}

/** The mascot's glyph for each stage. The presence state stays `thinking` throughout. */
export function replyStageExpression(stage: ReplyStage) {
  return stage === 'looking' ? 'focused' : stage === 'writing' ? 'typing' : 'thinking';
}

type ThreadRow = { id: string; serverId?: string; role: 'assistant' | 'user'; status: 'failed' | 'pending' | 'sent'; createdAt: number; replyOf?: string; text: string };

export type BubbleMarks = {
  /** A second or third bubble of a sent reply (not a holding line). */
  continues: boolean;
  /** Another bubble of the same reply follows this one. */
  continued: boolean;
  /** On the last bubble of a split reply: the whole reply, for Copy. */
  replyText?: string;
};

/**
 * Groups each sent reply with its later bubbles. A row naming a reply (`replyOf`) is a later
 * bubble when that reply is done and came before it; otherwise it is the reply's holding line,
 * which the reply moved past when it ended.
 */
export function markBubbles<T extends ThreadRow>(rows: readonly T[]): Map<string, BubbleMarks> {
  const replies = new Map(rows.flatMap(row => (row.role === 'assistant' && row.serverId ? [[row.serverId, row] as const] : [])));
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    if (row.role !== 'assistant' || !row.replyOf) continue;
    const reply = replies.get(row.replyOf);
    if (!reply || reply.status === 'pending' || reply.createdAt >= row.createdAt) continue;
    groups.set(reply.id, [...(groups.get(reply.id) ?? [reply]), row]);
  }
  const marks = new Map<string, BubbleMarks>();
  for (const group of groups.values()) {
    group.sort((a, b) => a.createdAt - b.createdAt);
    const replyText = group.map(row => row.text.trim()).filter(Boolean).join('\n\n');
    group.forEach((row, index) => {
      const last = index === group.length - 1;
      marks.set(row.id, { continues: index > 0, continued: !last, ...(last ? { replyText } : {}) });
    });
  }
  return marks;
}

export type BubblePause = { baseMs: number; perWordMs: number; minMs: number; maxMs: number };

/** The pause before a later bubble shows: about the time it takes to type it, capped. */
export function bubblePauseMs(nextText: string, pause: BubblePause) {
  const words = nextText.split(/\s+/).filter(Boolean).length;
  return Math.round(Math.min(pause.maxMs, Math.max(pause.minMs, pause.baseMs + words * pause.perWordMs)));
}

/**
 * When each later bubble of one reply shows, counted from the moment the first did. The first
 * bubble is never held; each later one waits for the pause that its own length earns.
 */
export function bubbleDelays(laterBubbles: readonly string[], pause: BubblePause): number[] {
  let at = 0;
  return laterBubbles.map(text => (at += bubblePauseMs(text, pause)));
}

/**
 * Later bubbles that just arrived together and should show one at a time, with their delays from
 * now. Rows already seen (initial history, older pages, a reload) never wait.
 */
export function planBubbleReveals(rows: readonly ThreadRow[], marks: Map<string, BubbleMarks>, seen: ReadonlySet<string>, pause: BubblePause) {
  const fresh = rows.filter(row => marks.get(row.id)?.continues && !seen.has(row.id));
  const byReply = new Map<string, ThreadRow[]>();
  for (const row of fresh) byReply.set(row.replyOf!, [...(byReply.get(row.replyOf!) ?? []), row]);
  return [...byReply.values()].flatMap(group => {
    const delays = bubbleDelays(group.map(row => row.text), pause);
    return group.map((row, index) => ({ id: row.id, delayMs: delays[index] }));
  });
}
