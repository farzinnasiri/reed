import { HOLDING_LINE_AFTER_MS, writeHoldingLine } from '../agents/holding';
import type { Steer } from '../agents/thinker';
import type { AddedMessage, TurnPort } from '../core/ports';
import type { CoachingAgreement } from '../core/types';
import type { ModelPair } from '../models/resilience';
import type { EngineTracer } from '../tracing/tracer';
import { activityLabel } from './activity';

// What the person sees while a reply is made, on the engine's side: the honest activity label,
// messages they add mid-turn, and the holding line. Everything here talks to an optional
// TurnPort and is best effort: a failed progress update never fails the reply itself.

export class ReplyProgress {
  activity: string | null = null;
  firstSignalAt: number | null = null;
  readonly added: AddedMessage[] = [];
  holdingLine: string | null = null;
  holdingSentAt: number | null = null;
  private holdingTimer: ReturnType<typeof setTimeout> | null = null;
  private holdingWork: Promise<void> | null = null;
  private readonly holdingAbort = new AbortController();

  constructor(private readonly port: TurnPort | undefined, private readonly timeZone: string) {}

  /** A tool is starting: show what it is doing, if it says anything new. */
  readonly onToolStart = (name: string, args: Record<string, unknown>) => {
    const label = activityLabel(name, args);
    if (!label || label === this.activity) return;
    this.activity = label;
    this.firstSignalAt ??= Date.now();
    void this.port?.setActivity(label).catch(() => undefined);
  };

  /** The thinking loop's view of double texting, or none when nobody is watching. */
  steer(): Steer | undefined {
    const port = this.port;
    if (!port) return undefined;
    return {
      take: async () => this.fold(await port.takeAdded().catch(() => [])),
      finish: async allowMore => this.fold(await port.startWriting(allowMore).catch(() => [])),
    };
  }

  /** A Fast reply escalated to Thinking: recorded on the reply. The label comes from think_harder's own activity. */
  escalate() {
    void this.port?.escalate().catch(() => undefined);
  }

  /** Thinking is over: the reply is writing, and nothing more is folded in. */
  async startWriting() {
    if (this.port) this.fold(await this.port.startWriting(false).catch(() => []));
  }

  /**
   * After HOLDING_LINE_AFTER_MS, writes and sends one short "on it" line, unless thinking is done
   * first. `settleHolding` must be called once thinking ends.
   */
  startHoldingTimer(args: { message: () => string; language: CoachingAgreement['language']; models: ModelPair | undefined; tracer: EngineTracer }) {
    const { port } = this;
    if (!port || !args.models) return;
    const models = args.models;
    this.holdingTimer = setTimeout(() => {
      this.holdingWork = (async () => {
        const line = await writeHoldingLine({ message: args.message(), activity: this.activity, language: args.language, models, tracer: args.tracer, signal: this.holdingAbort.signal }).catch(() => null);
        if (!line || this.holdingAbort.signal.aborted) return;
        // The server refuses it once the reply is writing, so it is never sent after the voice started.
        if (await port.sendHoldingLine(line).catch(() => false)) {
          this.holdingLine = line;
          this.holdingSentAt = Date.now();
          this.firstSignalAt ??= this.holdingSentAt;
        }
      })();
    }, HOLDING_LINE_AFTER_MS);
  }

  /** Stops a holding line that isn't out yet and waits for one that is on its way. Call after startWriting. */
  async settleHolding() {
    this.cancelHolding();
    await this.holdingWork;
  }

  cancelHolding() {
    if (this.holdingTimer) clearTimeout(this.holdingTimer);
    this.holdingAbort.abort();
  }

  /** Their message as the voice reads it: what they sent first, then what they added meanwhile. */
  withAdded(message: string) {
    return this.added.length ? `${message}\n\n${renderAdded(this.added, this.timeZone, 'Then, while you were looking into it, they added')}` : message;
  }

  private fold(added: AddedMessage[]) {
    if (!added.length) return null;
    this.added.push(...added);
    return renderAdded(added, this.timeZone, '# They added, while you were thinking');
  }
}

function renderAdded(added: AddedMessage[], timeZone: string, heading: string) {
  return [heading, ...added.map(message => `[${clock(message.at, timeZone)}] ${message.content}`)].join('\n');
}

/** Several messages sent in a row, as one message for Reed to answer. One message stays as it is. */
export function renderTheirMessages(messages: AddedMessage[], timeZone: string) {
  if (messages.length === 1) return messages[0].content;
  return ['They sent these one after another:', ...messages.map(message => `[${clock(message.at, timeZone)}] ${message.content}`)].join('\n');
}

function clock(at: number, timeZone: string) {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(new Date(at));
}
