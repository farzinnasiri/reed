import { setConversationFeedbackVisible } from '../reed-feedback';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useSharedValue } from 'react-native-reanimated';
import { useReedReducedMotion } from '@/design/use-reed-reduced-motion';
import { useLowPower } from './use-low-power';
import { reedMotion } from '@/design/motion';
import { useMascot } from '../mascot';
import type { ReedMessage, ReplyStatus, VoiceComposerStatus } from '../reed.types';
import { deriveReedPresence, presenceExpressions, type PresenceBeat, type ReedDraftLevel } from './presence-state';
import { usePresenceActivity } from './use-presence-activity';
import { replyRevealDuration } from '../thread/reply-reveal';
import { homeExpression, type HomeMoment } from './home-expression';
import { usePendingPresence } from './use-pending-presence';

type PresenceInput = {
  home?: HomeMoment;
  attachmentCount: number;
  draftLevel: ReedDraftLevel;
  hasActiveSession: boolean;
  hasAttachmentError: boolean;
  isComposerFocused: boolean;
  isPreparingAttachments: boolean;
  isReady: boolean;
  /** The pending reply as the server reports it, or null when Reed is not replying. */
  reply: ReplyStatus | null;
  messages: ReedMessage[];
  voiceStatus: VoiceComposerStatus;
};

export function useReedPresence(input: PresenceInput) {
  const active = usePresenceActivity();
  const [feedbackOwner] = useState(() => Symbol('conversation'));
  useLayoutEffect(() => {
    setConversationFeedbackVisible(feedbackOwner, active);
    return () => setConversationFeedbackVisible(feedbackOwner, false);
  }, [active, feedbackOwner]);
  const reduced = useReedReducedMotion();
  const lowPower = useLowPower();
  const [beat, setBeat] = useState<PresenceBeat>(null);
  const [previousActive, setPreviousActive] = useState(active);
  if (previousActive !== active) { setPreviousActive(active); setBeat(null); }
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isReplyPending = input.reply !== null;
  const state = deriveReedPresence({ ...input, isReplyPending, beat: active ? beat : null, hasError: input.hasAttachmentError });
  const sharedState = useSharedValue(state);
  const wordAt = useSharedValue(0);
  const receivedAt = useSharedValue(0);
  const pendingPresence = usePendingPresence({ active, pending: isReplyPending, stage: input.reply?.stage ?? 'received', activity: input.reply?.activity, thinking: input.reply?.thinking, recovering: Boolean(input.reply?.recovery), transcribing: input.voiceStatus === 'transcribing' });
  const home = input.home;
  const faceState = state === 'listening' && input.voiceStatus === 'idle' ? 'resting' : state;
  const expression = home ? homeExpression(faceState, home, input.messages, input.reply?.stage === 'looking')
    : state === 'thinking' ? pendingPresence.expression : presenceExpressions[state];
  const mascot = useMascot(expression, { enabled: active, transition: home ? 'quick' : 'smooth' });
  const isHome = !!home;
  const { act, lookAt, play, react, stop } = mascot;

  const clearBeat = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setBeat(null);
  }, []);
  const receive = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    receivedAt.set(Date.now());
    setBeat('received');
    act(isHome ? 'tick' : 'hop');
    timer.current = setTimeout(clearBeat, reedMotion.presence.receivedMs);
  }, [act, clearBeat, isHome, receivedAt]);

  useEffect(() => { sharedState.set(state); }, [sharedState, state]);
  useEffect(() => {
    const target = state === 'speaking' || (isHome && state === 'thinking') ? 'message'
      : state === 'waitingOnYou' ? 'suggestions'
        : state === 'following' ? 'composer' : 'center';
    lookAt(target);
  }, [isHome, lookAt, state]);

  // Baseline the initial history, then acknowledge only a newer completed reply.
  const lastReply = input.messages.findLast(message => message.role === 'assistant'
    && message.status === 'sent' && !message.isAgentThinkingMessage);
  const seenReply = useRef<{ id: string | null; createdAt: number; active: boolean } | null>(null);
  const lastReplyId = lastReply?.id ?? null;
  const lastReplyAt = lastReply?.createdAt ?? 0;
  const hasReplies = Boolean(lastReply?.replies?.length);
  useLayoutEffect(() => {
    if (!input.isReady) return;
    const previous = seenReply.current;
    seenReply.current = { id: lastReplyId, createdAt: lastReplyAt, active };
    if (!active || !previous?.active || !lastReplyId || previous.id === lastReplyId || lastReplyAt <= previous.createdAt) return;
    if (timer.current) clearTimeout(timer.current);
    setBeat('speaking');
    timer.current = setTimeout(() => {
      setBeat(hasReplies ? 'waitingOnYou' : null);
      timer.current = hasReplies ? setTimeout(clearBeat, reedMotion.presence.waitingMs) : null;
    }, reduced ? reedMotion.reply.reducedMs : replyRevealDuration() + (lastReply?.widget ? reedMotion.reply.widgetSettleMs : 0));
  }, [active, clearBeat, hasReplies, input.isReady, lastReplyAt, lastReplyId, lastReply?.serverId, lastReply?.text, lastReply?.widget, reduced]);

  const previousAttachments = useRef(input.attachmentCount);
  useEffect(() => {
    if (active && input.attachmentCount > previousAttachments.current && !isReplyPending) play(isHome ? ['curious'] : [{ expression: 'surprised', ms: 700 }, { expression: 'curious', ms: 1400 }]);
    previousAttachments.current = input.attachmentCount;
  }, [active, input.attachmentCount, isHome, isReplyPending, play]);

  const previousDraft = useRef('');
  const lastWordAt = useRef(0);
  const onDraftChanged = useCallback((text: string) => {
    const grew = text.length > previousDraft.current.length;
    previousDraft.current = text;
    const now = Date.now();
    if (active && !isReplyPending && grew && /[\s.,!?;:]$/u.test(text)
      && text.trim().length > 0 && now - lastWordAt.current >= reedMotion.presence.wordThrottleMs) {
      lastWordAt.current = now;
      wordAt.set(now);
      if (!isHome) act('tick');
    }
  }, [act, active, isHome, isReplyPending, wordAt]);

  useEffect(() => {
    if (!active && timer.current) clearTimeout(timer.current);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [active]);

  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [mountedAt] = useState(Date.now);
  const activityAt = useRef(mountedAt);
  const asleep = useRef(false);
  const [sleeping, setSleeping] = useState(false);
  const wake = useCallback(() => {
    activityAt.current = Date.now();
    if (asleep.current) { asleep.current = false; setSleeping(false); if (isHome) stop(); else { react('surprised', reedMotion.presence.hopMs); act('hop'); } }
  }, [act, isHome, react, stop]);
  const canIdle = active && !lowPower && state === 'resting';
  useEffect(() => {
    if (!canIdle) { if (idleTimer.current) clearTimeout(idleTimer.current); wake(); return; }
    function tick() {
      const age = Date.now() - activityAt.current;
      if (age >= reedMotion.touch.sleepyMs) {
        asleep.current = true; setSleeping(true); play([{ expression: 'sleepy', ms: reedMotion.touch.sleepyMs, speed: 0.7, transition: 'slow' }]);
        idleTimer.current = setTimeout(tick, reedMotion.touch.glanceMinMs);
      } else {
        if (age >= reedMotion.touch.idleMs && !reduced) {
          lookAt(Math.random() > 0.5 ? 'left' : 'right');
          idleTimer.current = setTimeout(() => { lookAt('center'); idleTimer.current = setTimeout(tick, reedMotion.touch.glanceMinMs + Math.random() * (reedMotion.touch.glanceMaxMs - reedMotion.touch.glanceMinMs)); }, reedMotion.presence.waitingMs);
        } else idleTimer.current = setTimeout(tick, reduced ? reedMotion.touch.glanceMinMs : Math.max(1, reedMotion.touch.idleMs - age));
      }
    }
    idleTimer.current = setTimeout(tick, reedMotion.touch.idleMs);
    return () => { if (idleTimer.current) clearTimeout(idleTimer.current); };
  }, [canIdle, lookAt, play, reduced, wake]);

  return { active, sleeping, hint: input.voiceStatus === 'listening' ? 'Listening' : pendingPresence.hint, mascot, onDraftChanged: (text: string) => { wake(); onDraftChanged(text); }, touch: wake, receive, receivedAt, sharedState, state, wordAt };
}
