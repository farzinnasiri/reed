/** One reaction from the other participant on a message. */
export const MESSAGE_REACTIONS = [
  '👍',
  '❤️',
  '😂',
  '🔥',
  '💪',
  '👏',
  '🤔',
  '😮',
  '😢',
  '👎',
  '😐',
  '😠',
  '😞',
  '😊',
  '🙄',
] as const;
export type MessageReaction = (typeof MESSAGE_REACTIONS)[number];

export function parseMessageReaction(
  value: unknown,
): MessageReaction | undefined {
  return typeof value === 'string'
    ? MESSAGE_REACTIONS.find((emoji) => emoji === value)
    : undefined;
}

/** Leave at least two user turns between Reed reactions, even if the model overuses them. */
export function canReedReact(
  recentUserMessages: readonly { reaction?: MessageReaction }[],
) {
  return !recentUserMessages.slice(-2).some((message) => message.reaction);
}

export function reactionHistorySignal(message: {
  role: string;
  reaction?: MessageReaction;
}) {
  if (!message.reaction) return '';
  return ` [${message.role === 'assistant' ? 'User' : 'Reed'} reaction: ${message.reaction}]`;
}
