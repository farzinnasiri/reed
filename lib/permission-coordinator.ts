import type { PermissionPrompt, PermissionPromptChoice } from './permission-prompts';

export type PermissionKind = 'microphone' | 'camera' | 'camera_storage' | 'notifications';
export type PermissionSnapshot = { granted: boolean; canAskAgain: boolean; status: string };
export type PermissionAdapter = {
  get: () => Promise<PermissionSnapshot>;
  request: () => Promise<PermissionSnapshot>;
  browser?: boolean;
  explainRetry?: boolean;
  context?: 'rest_timer' | 'coach_updates';
};

/** Serializes OS requests and Reed explanations, sharing only in-flight work. */
export function createPermissionCoordinator({ isActive, openSettings, present, onChange }: {
  isActive: () => boolean;
  openSettings: () => Promise<unknown>;
  present: (prompt: PermissionPrompt) => Promise<PermissionPromptChoice>;
  onChange?: (kind: PermissionKind) => void;
}) {
  const pending = new Map<PermissionKind, Promise<boolean>>();
  const used = new Map<PermissionKind, PermissionAdapter>();
  let queue: Promise<unknown> = Promise.resolve();

  async function run(kind: PermissionKind, adapter: PermissionAdapter): Promise<boolean> {
    const prompt = (reason: PermissionPrompt['reason']) => present({
      kind, reason, browser: adapter.browser === true, context: adapter.context,
    });
    try {
      if (!isActive()) return false;
      let permission = await adapter.get();
      if (permission.granted) return true;
      if (!permission.canAskAgain) {
        const choice = await prompt('blocked');
        if (choice === 'settings' && !adapter.browser && isActive()) await openSettings();
        // Returning from Settings never starts capture or another prompt.
        return false;
      }
      if (permission.status === 'denied' && adapter.explainRetry) {
        if (await prompt('retry') !== 'continue') return false;
        permission = await adapter.get();
        if (permission.granted) return true;
        if (!permission.canAskAgain) return false;
      }
      if (!isActive()) return false;
      const requested = await adapter.request();
      if (requested.granted) return true;
      // Respect the OS decision without another request or a Settings upsell.
      if (isActive()) await prompt('denied');
      return false;
    } catch {
      if (isActive()) await prompt('unavailable');
      return false;
    }
  }

  return {
    ensure(kind: PermissionKind, adapter: PermissionAdapter): Promise<boolean> {
      const existing = pending.get(kind);
      if (existing) return existing;
      used.set(kind, adapter);
      const operation = queue.then(() => run(kind, adapter));
      pending.set(kind, operation);
      queue = operation.catch(() => false);
      void operation.finally(() => {
        if (pending.get(kind) === operation) pending.delete(kind);
        onChange?.(kind);
      });
      return operation;
    },
    /** Settings/foreground refresh is read-only and never resumes capture. */
    async recheck() {
      await Promise.all([...used].map(async ([kind, adapter]) => {
        try { await adapter.get(); onChange?.(kind); } catch { /* Feature handles unavailable access on use. */ }
      }));
    },
  };
}
