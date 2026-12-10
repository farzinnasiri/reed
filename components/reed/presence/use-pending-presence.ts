import { useEffect, useRef, useState } from 'react';
import { reedMotion } from '@/design/motion';
import { replyStageExpression, replyStageLabel, type ReplyStage } from '@/domains/reed/reply-flow';
import type { MascotExpression } from '../mascot';

/** Used only after the backend reports a failed model attempt. */
export const REED_RECOVERY_LINES = [
  'Give me a second, mate.',
  'Let me give that another go.',
  "Hang tight. I'm still here.",
  "One moment. I'm on it.",
  'Bear with me for a second.',
  'Still with you. Give me a moment.',
] as const;

/**
 * The status line and glyph while Reed works on a reply. The line is the stage the server reports
 * (`domains/reed/reply-flow.ts`), shown after a short delay so a quick reply never flashes one. A
 * reported model failure switches at once to the rotating recovery lines. Hidden surfaces stop
 * scheduling; completion hides the line immediately.
 */
export function usePendingPresence({ active, pending, stage, activity, thinking = false, recovering = false, transcribing }: {
  active: boolean;
  pending: boolean;
  stage: ReplyStage;
  activity?: string | null;
  /** The reply runs as Thinking (docs/state-machines.md §4). */
  thinking?: boolean;
  recovering?: boolean;
  transcribing: boolean;
}): { hint: string | null; expression: MascotExpression } {
  const run = useRef<{ kind: string; startedAt: number; offset: number } | null>(null);
  const [tick, setTick] = useState<{ kind: string; startedAt: number; offset: number; at: number } | null>(null);
  const kind = transcribing ? 'transcribing' : pending ? recovering ? 'recovery' : 'reply' : null;
  const hintDelayMs = kind === 'recovery' ? 0 : reedMotion.presence.hintDelayMs;
  const [previousKind, setPreviousKind] = useState(kind);
  if (previousKind !== kind) {
    setPreviousKind(kind);
    setTick(null);
  }

  useEffect(() => {
    if (kind === null) {
      run.current = null;
      return;
    }
    if (run.current?.kind !== kind) {
      run.current = { kind, startedAt: Date.now(), offset: Math.floor(Math.random() * REED_RECOVERY_LINES.length) };
    }
    if (!active) return;
    const current = run.current;
    const { recoveryStepMs } = reedMotion.presence;
    let timer: ReturnType<typeof setTimeout>;
    function advance() {
      const at = Date.now();
      setTick({ ...current, at });
      const age = at - current.startedAt;
      if (age < hintDelayMs) timer = setTimeout(advance, Math.max(1, hintDelayMs - age));
      // Only recovery copy rotates; a stage line changes when the stage does.
      else if (current.kind === 'recovery') timer = setTimeout(advance, recoveryStepMs - ((age - hintDelayMs) % recoveryStepMs));
    }
    advance();
    return () => clearTimeout(timer);
  }, [active, hintDelayMs, kind]);

  const age = tick?.kind === kind ? Math.max(0, tick.at - tick.startedAt) : 0;
  const visible = active && kind !== null && tick?.kind === kind && age >= hintDelayMs;
  const step = Math.max(0, Math.floor((age - hintDelayMs) / reedMotion.presence.recoveryStepMs));
  const hint = !visible ? null
    : kind === 'transcribing' ? 'Transcribing'
      : kind === 'recovery' ? REED_RECOVERY_LINES[(tick.offset + step) % REED_RECOVERY_LINES.length]
        : replyStageLabel(stage, activity, thinking);
  return { hint, expression: pending && !transcribing && !recovering ? replyStageExpression(stage) : 'thinking' };
}
