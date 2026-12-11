import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuth } from '@clerk/expo';
import { useConvexAuth, useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from '@/convex/_generated/api';

type Viewer = NonNullable<FunctionReturnType<typeof api.profiles.viewer>>;
const KEY = 'reed.viewer.v1';
// Long enough for a normal start to finish signing in, short enough to open a workout without signal.
const OFFLINE_START_MS = 3_000;

/**
 * Who is signed in, for the navigator. Without signal nobody can be confirmed, so the last person
 * stays (kept on the phone too, for a cold start) until Clerk says they signed out.
 */
export function useViewerSession() {
  const { isLoaded: isClerkLoaded, isSignedIn } = useAuth();
  const { isAuthenticated, isLoading: isConvexAuthLoading } = useConvexAuth();
  const session = Boolean(isSignedIn && isAuthenticated);
  const liveViewer = useQuery(api.profiles.viewer, session ? {} : 'skip');
  const [knownViewer, setKnownViewer] = useState<Viewer | null>();
  const [mayStartOffline, setMayStartOffline] = useState(false);
  const signedOut = isClerkLoaded && !isSignedIn;
  if (liveViewer && liveViewer !== knownViewer) setKnownViewer(liveViewer);
  if (signedOut && knownViewer) setKnownViewer(null);

  useEffect(() => {
    void AsyncStorage.getItem(KEY)
      .then(stored => {
        if (!stored) return;
        const remembered = JSON.parse(stored) as Viewer;
        setKnownViewer(current => current === undefined ? remembered : current);
      })
      .catch(() => {});
    const timer = setTimeout(() => setMayStartOffline(true), OFFLINE_START_MS);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (liveViewer) void AsyncStorage.setItem(KEY, JSON.stringify(liveViewer)).catch(() => {});
    else if (signedOut) void AsyncStorage.removeItem(KEY).catch(() => {});
  }, [liveViewer, signedOut]);

  // Seen live this run: hold at once. Only remembered: give the connection its chance first.
  const [confirmed, setConfirmed] = useState(false);
  if (session && liveViewer && !confirmed) setConfirmed(true);
  if (signedOut && confirmed) setConfirmed(false);
  const holding = Boolean(!session && !signedOut && knownViewer && (confirmed || mayStartOffline));
  const viewer = session && liveViewer !== undefined ? liveViewer : holding || confirmed ? knownViewer : undefined;
  const pending = !holding && (!isClerkLoaded || isConvexAuthLoading || (session && viewer === undefined));
  return { holding, isClerkLoaded, isConvexAuthLoading, pending, session, viewer };
}

// The person whose app is open: set only while the signed-in app shows.
const Context = createContext<Viewer | null>(null);

export function SignedInViewerProvider({ viewer, children }: { viewer: Viewer | null; children: ReactNode }) {
  return <Context.Provider value={viewer}>{children}</Context.Provider>;
}

export function useSignedInViewer() {
  return useContext(Context);
}
