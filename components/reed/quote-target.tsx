import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { quoteExcerpt, type Quote } from '@/domains/reed/quote';
import type { ReedMessage } from './reed.types';

// The message the person is answering directly (swipe to reply), shared by the chat and the
// workout sheet like the draft. Rows only set it, so they don't re-render when it changes.

const TargetContext = createContext<Quote | null>(null);
const ChooseContext = createContext<{ choose: (message: ReedMessage) => void; clear: () => void } | null>(null);

export function QuoteTargetProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<Quote | null>(null);
  const actions = useMemo(() => ({
    choose: (message: ReedMessage) => {
      const text = message.replyText ?? message.text;
      if (!message.serverId || message.status !== 'sent' || !text.trim()) return;
      setTarget({ messageId: message.serverId, role: message.role, excerpt: quoteExcerpt(text) });
    },
    clear: () => setTarget(null),
  }), []);
  return <ChooseContext.Provider value={actions}><TargetContext.Provider value={target}>{children}</TargetContext.Provider></ChooseContext.Provider>;
}

export function useQuoteTarget() {
  return useContext(TargetContext);
}

/** Null outside the provider (a thread shown on its own): swipe to reply is off there. */
export function useQuoteChooser() {
  return useContext(ChooseContext);
}
