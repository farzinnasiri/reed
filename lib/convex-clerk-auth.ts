import { useAuth } from '@clerk/expo';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';

/**
 * Clerk auth for Convex's `ConvexProviderWithAuth`. Same token rules as `convex/react-clerk`,
 * plus one thing it lacks: another attempt after the connection or the app comes back.
 *
 * Convex marks itself unauthenticated when a token fetch fails (offline, suspended tab) and only
 * asks again when `fetchAccessToken` changes. The stock adapter rebuilds it only for a new
 * session or organization, so after a reconnect the app waited on auth indefinitely.
 */
export function useClerkAuthForConvex() {
  const { isLoaded, isSignedIn, getToken, orgId, orgRole, sessionId, sessionClaims } = useAuth();
  // Clerk's Expo hook does not memoize getToken; read the latest without making it a dependency.
  const latest = useRef({ getToken, audience: sessionClaims?.aud });
  useEffect(() => { latest.current = { getToken, audience: sessionClaims?.aud }; });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const retry = () => setAttempt(current => current + 1);
    const lifecycle = AppState.addEventListener('change', state => { if (state === 'active') retry(); });
    const web = Platform.OS === 'web' && typeof window !== 'undefined';
    if (web) window.addEventListener('online', retry);
    return () => {
      lifecycle.remove();
      if (web) window.removeEventListener('online', retry);
    };
  }, []);
  const fetchAccessToken = useCallback(async ({ forceRefreshToken }: { forceRefreshToken: boolean }) => {
    try {
      const { getToken: fetchToken, audience } = latest.current;
      return await fetchToken(audience === 'convex' ? { skipCache: forceRefreshToken } : { template: 'convex', skipCache: forceRefreshToken });
    } catch {
      return null;
    }
  // A new identity is what makes Convex call setAuth again: new session, organization, or reconnect.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId, orgRole, sessionId, attempt]);
  return useMemo(() => ({ isLoading: !isLoaded, isAuthenticated: isSignedIn ?? false, fetchAccessToken }), [isLoaded, isSignedIn, fetchAccessToken]);
}
