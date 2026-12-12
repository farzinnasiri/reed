/**
 * A message the person answered directly (swipe to reply), kept on their message as it was when
 * they quoted it. Reed reads it with their words; the thread shows it above them.
 */
export type Quote = { messageId: string; role: 'user' | 'assistant'; excerpt: string };

/** Enough of the quoted message for Reed to know which point they mean. */
export const QUOTE_EXCERPT_MAX = 280;

export function quoteExcerpt(text: string) {
  const plain = text.replace(/\s+/g, ' ').trim();
  return plain.length > QUOTE_EXCERPT_MAX ? `${plain.slice(0, QUOTE_EXCERPT_MAX - 1).trimEnd()}…` : plain;
}

/** Their words as Reed reads them, with the message they answered first. */
export function withQuote(content: string, quote: Pick<Quote, 'role' | 'excerpt'> | undefined) {
  if (!quote) return content;
  const whose = quote.role === 'assistant' ? 'your message' : 'their own earlier message';
  return `(replying to ${whose}: "${quote.excerpt}")\n${content}`;
}
