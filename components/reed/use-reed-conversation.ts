import { sanitizeReedUi } from '@/reed-engine/ui/types';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useConvexConnectionState, useMutation, useQuery } from 'convex/react';
import { conversationFailureFeedback, createConversationFeedback } from './reed-feedback';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { startClientWideEvent } from '@/lib/client-observability';
import { isThinkingPrelude } from '@/domains/reed/message-semantics';
import { useFiveMinuteNow } from '@/components/home/use-five-minute-now';
import type { ReedMessageContext } from '@/convex/reedSessionContext';
import { markBubbles, replyStageOf } from '@/domains/reed/reply-flow';
import type { ComposerSource, ReedMessage, ReplyStatus } from './reed.types';
import { useBubblePacing } from './thread/use-bubble-pacing';
import { replyModeStore } from './use-reply-mode';
import type { ReplyMode } from '@/domains/reed/reply-mode';

import { useReedHistory, type ServerReedMessage } from './use-reed-history';
import type { Quote } from '@/domains/reed/quote';

/** A sent message keeps the identity its optimistic row had, so it never remounts. */
function getRenderMessageId(message: ServerReedMessage) {
  if (message.role === 'user' && message.clientNonce) return `optimistic-user-${message.clientNonce}`;
  return message._id;
}

export function useReedConversation() {
  const now = useFiveMinuteNow();
  const presence = useQuery(api.reed.getPresence, { now });
  const history = useReedHistory(presence);
  const { fetchedMessages } = history;
  const effectiveFetchedMessages = fetchedMessages;
  // Every loaded message is in the active thread; its replies marked "off" come in one subscription.
  const threadId = fetchedMessages?.[0]?.threadId;
  const offFlags = useQuery(api.reedEvalFlags.listForThread, threadId ? { threadId } : 'skip');
  const offFlagByMessage = useMemo(() => new Map((offFlags ?? []).map(flag => [flag.assistantMessageId as string, { note: flag.note }])), [offFlags]);
  const sendReedMessage = useMutation(api.reed.sendMessage);
  const retryReedAssistantMessage = useMutation(api.reed.retryAssistantMessage);
  const [optimisticMessages, setOptimisticMessages] = useState<ReedMessage[]>([]);
  const connection = useConvexConnectionState();
  const attempts = useRef(new Map<string, { text: string; source: ComposerSource; attachments: Array<{ storageId: Id<'_storage'> }>; createdAt: number; context?: ReedMessageContext; replyMode: ReplyMode; quote?: Quote }>());


  const persistedMessages = useMemo<ReedMessage[]>(() => {
    if (!effectiveFetchedMessages) return [];

    const rows = effectiveFetchedMessages.filter(message => !(isThinkingPrelude(message))).map((message: ServerReedMessage): ReedMessage => {
      const renderId = getRenderMessageId(message);
      const rawSource = message.source;
      // Real replies are also stored as `system` (created pending, completed later). Only the prelude
      // is inserted already sent, so it is the one whose completion time equals its creation time.
      const isAgentThinkingMessage = isThinkingPrelude(message);

      return {
        createdAt: message.createdAt,
        completedAt: message.completedAt,
        chapterId: message.chapterId,
        attachments: message.attachments?.map(attachment => ({
          id: attachment._id,
          mediaType: attachment.mediaType,
          status: attachment.status,
          url: attachment.url,
        })),
        id: renderId,
        isAgentThinkingMessage,
        isCoachNote: rawSource === 'background_coach',
        isShared: rawSource === 'shared',
        relatedSession: message.relatedSession ?? null,
        replies: message.replies,
        replyRecovery: message.replyRecovery,
        replyStage: message.replyStage,
        replyActivity: message.replyActivity,
        replyThinking: message.replyMode === 'thinking' || message.replyEscalated === true,
        replyOf: message.replyOf,
        role: message.role,
        reaction: message.reaction,
        quote: message.quote,
        offFlag: message.role === 'assistant' ? offFlagByMessage.get(message._id) : undefined,
        serverId: message._id,
        source: rawSource === 'system' || rawSource === 'background_coach' || rawSource === 'shared' ? 'typed' : (rawSource as ComposerSource),
        status: message.status,
        text: message.content || (message.status === 'pending' ? '' : message.error ?? ''),
        widget: message.widget,
        ui: sanitizeReedUi(message.ui) ?? undefined,
      };
    });
    // A reply split into bubbles: the later ones continue it, and its actions go under the last.
    const bubbles = markBubbles(rows);
    return bubbles.size ? rows.map(row => {
      const marks = bubbles.get(row.id);
      return marks ? { ...row, continuesReply: marks.continues, replyContinued: marks.continued, replyText: marks.replyText } : row;
    }) : rows;
  }, [effectiveFetchedMessages, offFlagByMessage]);

  const messages = useMemo(() => {
    if (history.isLoadingInitialMessages) return optimisticMessages;
    if (!effectiveFetchedMessages) return persistedMessages;

    const visibleOptimistic = optimisticMessages.filter(message => {
      const nonce = message.id.replace(/^optimistic-user-/, '');
      return !effectiveFetchedMessages.some((serverMessage: ServerReedMessage) => serverMessage.clientNonce === nonce);
    });

    return persistedMessages.concat(visibleOptimistic).sort((left, right) => left.createdAt - right.createdAt);
  }, [effectiveFetchedMessages, history.isLoadingInitialMessages, optimisticMessages, persistedMessages]);

  // A reply's later bubbles show one at a time; until the last one shows, Reed is still writing.
  const paced = useBubblePacing(messages, !history.isLoadingInitialMessages);

  // At most one reply is pending per thread (docs/state-machines.md §4). A message still on its
  // way to the server will start or join one, so Reed is already reading it.
  const pendingReply = messages.findLast(message => message.role === 'assistant' && message.status === 'pending');
  // Offline, the bubble says it is waiting for a connection; Reed has not got it yet.
  const sending = connection.isWebSocketConnected && optimisticMessages.some(message => message.status === 'pending');
  const replyStage = pendingReply ? replyStageOf(pendingReply) : paced.holding ? 'writing' : sending ? 'received' : null;
  const replyActivity = pendingReply?.replyActivity ?? null;
  const replyRecovery = pendingReply?.replyRecovery ?? null;
  const replyThinking = pendingReply?.replyThinking ?? false;
  const reply = useMemo<ReplyStatus | null>(
    () => (replyStage ? { stage: replyStage, activity: replyActivity, recovery: replyRecovery, thinking: replyThinking } : null),
    [replyActivity, replyRecovery, replyStage, replyThinking],
  );

  const [previousFetchedMessages, setPreviousFetchedMessages] = useState(fetchedMessages);
  if (previousFetchedMessages !== fetchedMessages) {
    setPreviousFetchedMessages(fetchedMessages);
    const acknowledged = new Set(fetchedMessages?.flatMap(row => row.clientNonce ? [row.clientNonce] : []) ?? []);
    const remaining = optimisticMessages.filter(row => !acknowledged.has(row.id.replace(/^optimistic-user-/, '')));
    if (remaining.length !== optimisticMessages.length) setOptimisticMessages(remaining);
  }

  const submitAttempt = useCallback((nonce: string) => {
    const attempt = attempts.current.get(nonce);
    if (!attempt) return;
    setOptimisticMessages(current => current.map(message => message.id === `optimistic-user-${nonce}` ? { ...message, status: 'pending' as const } : message));
    const event = startClientWideEvent('reed.message_send', {
      'attachment.count': attempt.attachments.length, 'message.has_attachments': attempt.attachments.length > 0,
      'message.has_text': attempt.text.length > 0, 'message.source': attempt.source, 'screen.name': 'reed', 'send.step': 'convex_mutation',
    });
    void sendReedMessage({
      clientNonce: nonce, clientNow: Date.now(), clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      content: attempt.text, attachments: attempt.attachments, source: attempt.source, replyMode: attempt.replyMode, ...(attempt.context ? { context: attempt.context } : {}),
      ...(attempt.quote ? { quoteId: attempt.quote.messageId as Id<'reedMessages'> } : {}),
    }).then(() => {
      event.end({ 'send.step': 'saved' });
      attempts.current.delete(nonce);
    }).catch(error => {
      event.fail(error, 'reed-message-send-convex-mutation-failed', { 'send.step': 'failed' });
      setOptimisticMessages(current => current.map(message => message.id === `optimistic-user-${nonce}` ? { ...message, status: 'failed' as const } : message));
      conversationFailureFeedback();
    });
  }, [sendReedMessage]);

  const [observeFeedback] = useState(createConversationFeedback);
  useEffect(() => {
    observeFeedback(paced.visible, !history.isLoadingInitialMessages, connection.isWebSocketConnected);
  }, [connection.isWebSocketConnected, history.isLoadingInitialMessages, paced.visible, observeFeedback]);

  // Sending never waits for Reed: a reply in progress takes the message in, or a follow-up answers it.
  const sendPrompt = useCallback((prompt: string, source: ComposerSource, attachments: Array<{ storageId: Id<'_storage'> }> = [], context?: ReedMessageContext, quote?: Quote) => {
    const text = prompt.trim();
    if (!text && attachments.length === 0) return false;
    const now = Date.now();
    const nonce = `${now}-${Math.random().toString(36).slice(2)}`;
    // The mode is read as the message goes out; a resend of this message keeps it.
    attempts.current.set(nonce, { text, source, attachments, createdAt: now, context, replyMode: replyModeStore.snapshot(), quote });
    setOptimisticMessages(current => current.concat({
      createdAt: now, id: `optimistic-user-${nonce}`, role: 'user', source, status: 'pending', ...(quote ? { quote } : {}),
      text: text || `Attached ${attachments.length} image${attachments.length === 1 ? '' : 's'}`,
    }));
    submitAttempt(nonce);
    return `optimistic-user-${nonce}`;
  }, [submitAttempt]);

  const retryUserMessage = useCallback((message: ReedMessage) => {
    if (message.role !== 'user' || message.status !== 'failed') return;
    submitAttempt(message.id.replace(/^optimistic-user-/, ''));
  }, [submitAttempt]);

  const retryAssistantMessage = useCallback((message: ReedMessage) => {
    // The server answers one reply at a time per thread; a retry waits for the running one.
    if (message.role !== 'assistant' || message.status !== 'failed' || !message.serverId || pendingReply) return;
    void retryReedAssistantMessage({
      assistantMessageId: message.serverId as Id<'reedMessages'>,
      clientNow: Date.now(),
      clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }).catch(error => {
      const operation = startClientWideEvent('reed.retry');
      operation.fail(error, 'reed-assistant-retry-failed');
      conversationFailureFeedback();
    });
  }, [pendingReply, retryReedAssistantMessage]);

  return {
    ...history,
    presence,
    /** What the thread shows: no pending rows, and a reply's later bubbles once their pause is over. */
    messages: paced.visible.filter(message => !(message.role === 'assistant' && message.status === 'pending')),
    isOffline: !connection.isWebSocketConnected,
    hasSendError: paced.visible.at(-1)?.status === 'failed' || optimisticMessages.some(message => message.role === 'user' && message.status === 'failed'),
    retryUserMessage,
    /** Reed is working on a reply (or still showing its bubbles); null otherwise. */
    reply,
    sendPrompt,
    retryAssistantMessage,
  };
}
