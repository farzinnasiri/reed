import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import type { PermissionKind } from './permission-coordinator';
import { subscribePermissionChanges } from './permission-runtime';

/** Invalidates feature checks on foreground/Settings return, without requesting. */
export function usePermissionRevision(kind: PermissionKind) {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const refresh = () => setRevision(value => value + 1);
    const unsubscribe = subscribePermissionChanges(changed => { if (changed === kind) refresh(); });
    const foreground = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    return () => { unsubscribe(); foreground.remove(); };
  }, [kind]);
  return revision;
}
