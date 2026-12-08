type Message = {
  role: 'assistant' | 'user';
  source: string;
  status: 'failed' | 'pending' | 'sent';
  completedAt?: number;
  createdAt: number;
  attempt?: number;
  replyOf?: unknown;
};

/**
 * The old engine's "thinking..." preludes: inserted already sent, with no run of their own.
 * A real reply always has an attempt (it started pending), and a holding line or a later bubble
 * names its reply, so neither is a prelude even though both move to `createdAt === completedAt`.
 */
export function isThinkingPrelude(message: Message) {
  return (
    message.role === 'assistant' &&
    message.source === 'system' &&
    message.status === 'sent' &&
    message.attempt === undefined &&
    message.replyOf === undefined &&
    message.completedAt === message.createdAt
  );
}
