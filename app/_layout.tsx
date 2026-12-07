import { onboardingComplete } from '@/domains/profile/onboarding';
import {
  Figtree_400Regular,
  Figtree_500Medium,
  Figtree_600SemiBold,
  useFonts,
} from '@expo-google-fonts/figtree';
import { ClerkProvider, useAuth } from '@clerk/expo';
import { tokenCache } from '@clerk/expo/token-cache';
import { Stack, usePathname } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { ConvexProviderWithAuth, useConvexAuth, useQuery } from 'convex/react';
import { useClerkAuthForConvex } from '@/lib/convex-clerk-auth';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useEffect, useRef, useState } from 'react';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Platform, StatusBar, StyleSheet, View } from 'react-native';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { PostHogErrorBoundary, PostHogProvider } from 'posthog-react-native';
import { posthog } from '@/lib/posthog';
import { analytics } from '@/lib/analytics';
import {
  getStartupResult,
  getStartupViewerState,
  hideSplashAndEndStartup,
  markStartupAuthReady,
  markStartupConfigReady,
  markStartupFontsReady,
  markStartupViewerReady,
} from '@/lib/startup-observability';
import { Surface } from '@/components/ui/surface';
import { BootSplash } from '@/components/launch/boot-splash';
import { ReedText } from '@/components/ui/reed-text';
import { ScreenBackdrop } from '@/components/ui/screen-backdrop';
import { ReedThemeProvider, useReedTheme } from '@/design/provider';
import { HapticFeedbackLifecycle } from '@/design/haptic-feedback';
import { SoundFeedbackLifecycle } from '@/design/sound-feedback';
import { TimerPreferenceLifecycle } from '@/design/timer-preference';
import { ReedSafeArea } from '@/design/safe-area';
import { reedRadii } from '@/design/system';
import { appEnv } from '@/lib/env';
import { convex, missingPublicEnv } from '@/lib/convex';
import { api } from '@/convex/_generated/api';
import { AppPermissionProvider } from '@/components/ui/app-permission-provider';
import { PushDeviceProvider } from '@/lib/push-device-provider';

export {
  ErrorBoundary,
} from 'expo-router';

SplashScreen.preventAutoHideAsync().catch(() => {});

export default function RootLayout() {
  const [fontsLoaded, fontLoadError] = useFonts({
    Figtree_400Regular,
    Figtree_500Medium,
    Figtree_600SemiBold,
  });
  const pathname = usePathname();
  const previousPathname = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (previousPathname.current !== pathname) {
      analytics.screen(pathname, previousPathname.current);
      previousPathname.current = pathname;
    }
  }, [pathname]);

  useEffect(() => {
    if (!fontsLoaded && !fontLoadError) {
      return;
    }

    markStartupFontsReady(Boolean(fontLoadError));
  }, [fontLoadError, fontsLoaded]);

  if (!fontsLoaded && !fontLoadError) {
    return <BootSplash />;
  }

  return (
    <SafeAreaProvider>
      <ReedSafeArea>
        <ReedThemeProvider>
          <HapticFeedbackLifecycle />
          <SoundFeedbackLifecycle />
          <TimerPreferenceLifecycle />
          <GestureHandlerRootView style={styles.gestureRoot}>
            <KeyboardProvider>
              <PostHogProvider
                client={posthog}
                autocapture={{
                  captureScreens: false,
                  captureTouches: true,
                  propsToCapture: ['testID'],
                  maxElementsCaptured: 20,
                }}
              >
                <PostHogErrorBoundary
                  additionalProperties={() => ({
                    'error.boundary': 'root',
                    'event.kind': 'operational',
                    'screen.name': pathname,
                  })}
                  fallback={RootErrorFallback}
                >
                  <AppPermissionProvider><RootApp /></AppPermissionProvider>
                </PostHogErrorBoundary>
              </PostHogProvider>
            </KeyboardProvider>
          </GestureHandlerRootView>
        </ReedThemeProvider>
      </ReedSafeArea>
    </SafeAreaProvider>
  );
}

function RootErrorFallback() {
  return (
    <>
      <StatusBar barStyle="light-content" />
      <ScreenBackdrop>
        <SafeAreaView style={styles.safeArea}>
          <View style={styles.screen}>
            <Surface>
              <ReedText variant="caption">Reed</ReedText>
              <ReedText variant="display">Something went wrong.</ReedText>
              <ReedText tone="muted">Close and reopen the app.</ReedText>
            </Surface>
          </View>
        </SafeAreaView>
      </ScreenBackdrop>
    </>
  );
}

function RootApp() {
  const { theme } = useReedTheme();
  const hasBootBlockingConfigError = !convex || missingPublicEnv.length > 0;

  useEffect(() => {
    if (hasBootBlockingConfigError) {
      markStartupConfigReady(missingPublicEnv.length);
      hideSplashAndEndStartup('config_error', {
        'auth.state': 'not_started',
        'viewer.state': 'not_started',
      });
    }
  }, [hasBootBlockingConfigError]);

  if (hasBootBlockingConfigError) {
    return (
      <>
        <StatusBar barStyle="light-content" />
        <ScreenBackdrop>
          <SafeAreaView style={styles.safeArea}>
            <View style={styles.screen}>
              <Surface>
                <ReedText variant="caption">Missing environment</ReedText>
                <ReedText variant="display">Reed needs public Expo values before it can boot.</ReedText>
                <ReedText tone="muted">
                  Add the missing keys to <ReedText variant="bodyStrong">.env.dev</ReedText> and
                  restart Expo.
                </ReedText>
                <View style={styles.missingList}>
                  {missingPublicEnv.map(name => (
                    <View
                      key={name}
                      style={[
                        styles.missingSurface,
                        {
                          backgroundColor: theme.colors.surface,
                          borderColor: theme.colors.line,
                        },
                      ]}
                    >
                      <ReedText tone="danger" variant="bodyStrong">
                        {name}
                      </ReedText>
                    </View>
                  ))}
                </View>
              </Surface>
            </View>
          </SafeAreaView>
        </ScreenBackdrop>
      </>
    );
  }

  if (!convex) {
    return null;
  }

  const convexClient = convex;

  return (
    <ClerkProvider publishableKey={appEnv.clerkPublishableKey} tokenCache={tokenCache}>
      <ConvexProviderWithAuth client={convexClient} useAuth={useClerkAuthForConvex}>
        <RootNavigator />
      </ConvexProviderWithAuth>
    </ClerkProvider>
  );
}

function RootNavigator() {
  const { theme } = useReedTheme();
  const { isLoaded: isClerkLoaded, isSignedIn } = useAuth();
  const { isAuthenticated, isLoading: isConvexAuthLoading } = useConvexAuth();
  const session = isSignedIn && isAuthenticated;
  const liveViewer = useQuery(api.profiles.viewer, session ? {} : 'skip');
  // Convex re-authenticates on every token refresh and keeps retrying while offline; meanwhile it
  // reports loading/unauthenticated. Treating that as signed out swapped the navigator for the
  // splash and flipped the (app) guard, which redirected to `/` and back in a loop. A user Clerk
  // still calls signed in keeps their last known profile, and the app, until Clerk says otherwise.
  const [knownViewer, setKnownViewer] = useState(liveViewer);
  if (liveViewer && liveViewer !== knownViewer) setKnownViewer(liveViewer);
  if (isClerkLoaded && !isSignedIn && knownViewer) setKnownViewer(undefined);
  const holding = Boolean(isSignedIn && knownViewer && !session);
  const viewer = liveViewer ?? (holding ? knownViewer : undefined);
  const isAppReady = Boolean((session || holding) && onboardingComplete(viewer));
  const isRoutingPending = !isClerkLoaded || (isConvexAuthLoading && !holding) || Boolean(session && viewer === undefined);
  const hasMarkedAuthReady = useRef(false);
  const hasMarkedViewerReady = useRef(false);

  useEffect(() => {
    if (!isRoutingPending) {
      hideSplashAndEndStartup(getStartupResult(session, viewer), {
        'auth.state': session ? 'signed_in' : 'signed_out',
        'viewer.state': getStartupViewerState(session, viewer),
      });
    }
  }, [isRoutingPending, session, viewer]);

  useEffect(() => {
    if (!isClerkLoaded || isConvexAuthLoading || hasMarkedAuthReady.current) {
      return;
    }

    hasMarkedAuthReady.current = true;
    markStartupAuthReady(session);
  }, [isClerkLoaded, isConvexAuthLoading, session]);

  useEffect(() => {
    if (!session || viewer === undefined || hasMarkedViewerReady.current) {
      return;
    }

    hasMarkedViewerReady.current = true;
    markStartupViewerReady(session, viewer);
  }, [session, viewer]);

  useEffect(() => {
    if (viewer) {
      analytics.identifyProfile(viewer);
    }
  }, [viewer]);

  if (isRoutingPending) {
    return (
      <>
        <StatusBar barStyle="light-content" />
        <BootSplash />
      </>
    );
  }

  return (
    <>
      <StatusBar barStyle="light-content" />
      <PushDeviceProvider profileId={isAppReady && viewer ? viewer._id : null}>
      <Stack
        screenOptions={{
          animation: Platform.OS === 'web' ? 'none' : 'fade_from_bottom',
          contentStyle: { backgroundColor: theme.colors.canvas },
          fullScreenGestureEnabled: true,
          fullScreenGestureShadowEnabled: false,
          gestureEnabled: true,
          headerShown: false,
        }}
      >
        <Stack.Screen name="index" />
        <Stack.Protected guard={isAppReady}>
          <Stack.Screen name="(app)" />
        </Stack.Protected>
        <Stack.Screen name="+not-found" />
      </Stack>
      </PushDeviceProvider>
    </>
  );
}

const styles = StyleSheet.create({
  gestureRoot: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
  screen: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  missingList: {
    gap: 10,
  },
  missingSurface: {
    borderRadius: reedRadii.md,
    borderWidth: 1,
  },
});
