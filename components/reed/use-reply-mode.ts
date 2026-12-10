import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useSyncExternalStore } from 'react';
import { createReplyModeStore, type ReplyMode } from '@/domains/reed/reply-mode';

/** The device's Fast/Thinking choice. Sending reads it at the moment a message goes out. */
export const replyModeStore = createReplyModeStore(AsyncStorage);

export function useReplyMode(): { mode: ReplyMode; setMode: (mode: ReplyMode) => void } {
  useEffect(() => { void replyModeStore.hydrate(); }, []);
  const mode = useSyncExternalStore(replyModeStore.subscribe, replyModeStore.snapshot, () => 'fast' as const);
  return { mode, setMode: replyModeStore.set };
}
