// Fast or Thinking: how much thought the person asks Reed to put into a reply (the composer's
// switch). Kept on this device; anything unreadable or unavailable falls back to Fast. Only the
// message that starts a reply sets its mode (convex `reed.sendMessage`, docs/state-machines.md §4).

export type ReplyMode = 'fast' | 'thinking';

export const REPLY_MODE_KEY = 'reed.reply-mode.v1';

export function parseReplyMode(raw: unknown): ReplyMode {
  return raw === 'thinking' ? 'thinking' : 'fast';
}

type Storage = { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> };

/** One device-local preference: Fast until storage says otherwise, and Fast whenever storage fails. */
export function createReplyModeStore(storage: Storage) {
  let mode: ReplyMode = 'fast';
  let touched = false;
  let hydrating: Promise<void> | null = null;
  let writes: Promise<void> = Promise.resolve();
  const listeners = new Set<() => void>();
  const publish = (next: ReplyMode) => {
    if (next === mode) return;
    mode = next;
    listeners.forEach(listener => listener());
  };
  return {
    snapshot: (): ReplyMode => mode,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    /** Reads the saved choice once. A choice made before it arrives wins. */
    hydrate() {
      hydrating ??= (async () => {
        try {
          const saved = parseReplyMode(await storage.getItem(REPLY_MODE_KEY));
          if (!touched) publish(saved);
        } catch {
          // Unreadable storage: stay on Fast.
        }
      })();
      return hydrating;
    },
    set(next: ReplyMode) {
      touched = true;
      publish(next);
      writes = writes.then(() => storage.setItem(REPLY_MODE_KEY, next)).catch(() => undefined);
      return writes;
    },
  };
}
