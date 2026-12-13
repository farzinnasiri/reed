import AsyncStorage from '@react-native-async-storage/async-storage';
import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { getLocalDayBounds } from '@/lib/local-day';
import type { ReedMessage } from './reed.types';
import { useFiveMinuteNow } from '@/components/home/use-five-minute-now';

const LAST_SEEN_COACH_NOTE_KEY = 'reed:home:last-seen-coach-note:v1';

type HomeMode = 'chat' | 'today' | 'history';

/**
 * Home opens with Reed when he has a coach note you have
 * not seen, or when the conversation has gone cold (more than an hour since the last message,
 * using the server chapter rule); otherwise chat, resumed at the bottom. The mode is decided once
 * the data is in. Sending or opening history reveals the thread. A new
 * coach note or cold conversation on returning home or foregrounding starts Today (a newer note
 * replaces the one Today already shows). The "seen" marker is the creation time of the newest
 * coach note shown while the app is in front, kept on this device.
 */
export function useHomeMode({
  isLoadingMessages,
  messages,
  keepPlace = false,
}: {
  keepPlace?: boolean;
  isLoadingMessages: boolean;
  messages: ReedMessage[];
}) {
  const now = useFiveMinuteNow();
  const presence = useQuery(api.reed.getPresence, { now });
  const isFocused = useIsFocused();
  // undefined until storage has answered; null when nothing was ever stored.
  const [seenAt, setSeenAt] = useState<number | null | undefined>(undefined);
  const [mode, setMode] = useState<HomeMode | null>(null);
  const [wasFocused, setWasFocused] = useState(isFocused);
  // A note that arrives while the app is in the background has not been seen; Android keeps the
  // subscription alive there, so only mark notes seen while the app is in front.
  const [isAppActive, setIsAppActive] = useState(AppState.currentState !== 'background');
  const latestNote = findLatestCoachNote(messages);

  useEffect(() => {
    let isActive = true;
    void AsyncStorage.getItem(LAST_SEEN_COACH_NOTE_KEY)
      .then(value => {
        const parsed = value === null ? null : Number(value);
        if (isActive) setSeenAt(parsed !== null && Number.isFinite(parsed) ? parsed : null);
      })
      .catch(() => {
        if (isActive) setSeenAt(null);
      });
    return () => {
      isActive = false;
    };
  }, []);

  if (!mode && presence !== undefined && !isLoadingMessages && seenAt !== undefined) {
    const unseenNote = seenAt !== null && latestNote && latestNote.createdAt > seenAt ? latestNote : null;
    setMode(!keepPlace && (unseenNote || presence.wouldStartNewChapter) ? 'today' : 'chat');
    if (seenAt === null) setSeenAt(latestNote?.createdAt ?? 0);
  }
  // Persist the baseline or newly seen note; foreground callbacks read committed inputs.
  useEffect(() => {
    if (seenAt !== undefined && seenAt !== null) {
      void AsyncStorage.setItem(LAST_SEEN_COACH_NOTE_KEY, String(seenAt)).catch(() => {});
    }
  }, [seenAt]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', status => {
      setIsAppActive(status !== 'background');
      if (keepPlace || status !== 'active' || !mode || presence === undefined || seenAt === undefined) return;
      const unseenNote = seenAt !== null && latestNote && latestNote.createdAt > seenAt ? latestNote : null;
      // A newer note replaces the one Today already shows; a cold chat returns to Today.
      if (unseenNote) setMode('today');
      else if (mode === 'chat' && presence.wouldStartNewChapter) setMode('today');
    });
    return () => subscription.remove();
  }, [keepPlace, latestNote, presence, seenAt, mode]);
  if (wasFocused !== isFocused) {
    setWasFocused(isFocused);
    if (isFocused && mode && !keepPlace) {
      const unseenNote = seenAt !== undefined && seenAt !== null && latestNote && latestNote.createdAt > seenAt ? latestNote : null;
      if (unseenNote) setMode('today');
      else if (mode === 'chat' && presence?.wouldStartNewChapter) setMode('today');
      if (unseenNote) setSeenAt(unseenNote.createdAt);
    }
  }
  if (isFocused && isAppActive && mode && !keepPlace && seenAt !== undefined && seenAt !== null && latestNote && latestNote.createdAt > seenAt) {
    setSeenAt(latestNote.createdAt);
  }

  // A look back is reversible until the user starts a new exchange. A send
  // (including from another surface) must never leave a stale greeting over it.
  const enterChat = useCallback(() => setMode('chat'), []);
  const openHistory = useCallback(() => setMode('history'), []);
  const returnToOpening = useCallback(() => setMode('today'), []);

  // Only surface a still-unanswered note. Yesterday's wording (e.g. “today”) is stale,
  // but a session that just ended is still a good reason to ask how it felt.
  const dayStart = getLocalDayBounds(now).startAt;
  const last = messages.at(-1);
  const [lastId, setLastId] = useState(last?.id);
  if (lastId !== last?.id) {
    setLastId(last?.id);
    if (mode && mode !== 'chat' && last && !last.isCoachNote) setMode('chat');
  }
  const current = last && last === latestNote ? last : null;
  const note = current && current.createdAt >= dayStart ? current : null;
  const followUp = !note && current?.relatedSession && current.relatedSession.endedAt >= getLocalDayBounds(dayStart - 1).startAt
    ? current : null;
  return {
    dayStart,
    followUp,
    enterChat,
    openHistory,
    returnToOpening: mode === 'history' ? returnToOpening : undefined,
    mode: mode === 'history' ? 'chat' as const : mode,
    note,
  };
}

function findLatestCoachNote(messages: ReedMessage[]) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.isCoachNote && message.role === 'assistant' && message.status === 'sent') return message;
  }
  return null;
}
