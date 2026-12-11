import { useAuth } from '@clerk/expo';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { AppState, Platform } from 'react-native';

const RETRY_DELAYS_MS = [1_000, 2_000, 5_000, 10_000, 20_000];

/**
 * Clerk auth for Convex's `ConvexProviderWithAuth`. Same token rules as `convex/react-clerk`,
 * with one difference: while Clerk says someone is signed in, a token that can't be fetched is
 * waited for, never reported as missing.
 *
 * Convex treats a missing token as signed out: it drops every query result and sends what is queued
 * without an identity. Clerk tokens last a minute, so a minute without signal would do that. A new
 * `fetchAccessToken` does it too, so its identity must change only with the session.
 */
export function useClerkAuthForConvex() {
  const { isLoaded, isSignedIn, getToken, orgId, orgRole, sessionId, sessionClaims } = useAuth();
  // Clerk's Expo hook does not memoize getToken; read the latest without making it a dependency.
  const latest = useRef({ getToken, audience: sessionClaims?.aud, isSignedIn, sessionId });
  useEffect(() => { latest.current = { getToken, audience: sessionClaims?.aud, isSignedIn, sessionId }; });
  const waiting = useRef(new Set<() => void>());
  useEffect(() => {
    // Signal or the app came back: try now instead of at the end of the pause.
    const wake = () => { for (const resume of [...waiting.current]) resume(); };
    const lifecycle = AppState.addEventListener('change', state => { if (state === 'active') wake(); });
    const web = Platform.OS === 'web' && typeof window !== 'undefined';
    if (web) window.addEventListener('online', wake);
    return () => {
      lifecycle.remove();
      if (web) window.removeEventListener('online', wake);
      wake();
    };
  }, []);
  const fetchAccessToken = useCallback(async ({ forceRefreshToken }: { forceRefreshToken: boolean }) => {
    for (let attempt = 0; ; attempt += 1) {
      const { getToken: fetchToken, audience, isSignedIn: signedIn, sessionId: current } = latest.current;
      if (!signedIn || current !== sessionId) return null;
      try {
        const token = await fetchToken(audience === 'convex' ? { skipCache: forceRefreshToken } : { template: 'convex', skipCache: forceRefreshToken });
        if (token) return token;
      } catch {
        // No signal, or Clerk can't be reached.
      }
      await pause(RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)], waiting.current);
    }
  // A new identity is what makes Convex call setAuth again: new session or organization.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId, orgRole, sessionId]);
  return useMemo(() => ({ isLoading: !isLoaded, isAuthenticated: isSignedIn ?? false, fetchAccessToken }), [isLoaded, isSignedIn, fetchAccessToken]);
}

function pause(ms: number, waiting: Set<() => void>) {
  return new Promise<void>(resolve => {
    const resume = () => { clearTimeout(timer); waiting.delete(resume); resolve(); };
    const timer = setTimeout(resume, ms);
    waiting.add(resume);
  });
}
