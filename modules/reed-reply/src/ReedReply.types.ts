/** A reply typed into a notification that has not reached Reed yet. */
export type UnsentReply = { id: string; profileId: string; text: string };

export type ReedReplyNative = {
  unsent(): UnsentReply[];
  /** It is in the chat now. */
  sent(id: string): void;
};
