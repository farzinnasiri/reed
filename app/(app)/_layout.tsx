import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { Stack } from 'expo-router';
import { useUser } from '@clerk/expo';
import { Platform } from 'react-native';
import { useConvexAuth } from 'convex/react';
import { AppShell } from '@/components/home/app-shell';
import { ScreenBackdrop } from '@/components/ui/screen-backdrop';
import { useSignedInViewer } from '@/lib/signed-in-viewer';
import { useReedTheme } from '@/design/provider';
import { MessageActionsHost } from '@/components/reed/message-actions';
import { SessionMascotHost } from '@/components/reed/session/session-mascot';
import { ReedConversationProvider } from '@/components/reed/reed-conversation-context';
import { WorkoutSessionRuntimeProvider } from '@/components/workout/workout-session-runtime';

export default function AuthenticatedAppLayout() {
  const { theme } = useReedTheme();
  const { user } = useUser();
  const viewer = useSignedInViewer();
  const { isAuthenticated, isLoading } = useConvexAuth();

  // Still connecting is fine: queries wait. Refused is not: they would run as nobody.
  if (!viewer || (!isLoading && !isAuthenticated)) return null;

  return (
    <ScreenBackdrop>
      <WorkoutSessionRuntimeProvider key={viewer._id} profileId={viewer._id}>
        <ReedConversationProvider>
          <AppShell displayName={viewer.displayName ?? user?.fullName ?? 'there'}>
            <BottomSheetModalProvider>
              <Stack
                screenOptions={{
                  animation: Platform.OS === 'web' ? 'none' : 'fade',
                  contentStyle: { backgroundColor: theme.colors.canvas },
                  fullScreenGestureEnabled: false,
                  fullScreenGestureShadowEnabled: false,
                  gestureEnabled: false,
                  headerShown: false,
                }}
              >
                <Stack.Screen name="(tabs)" />
                <Stack.Screen name="progress" />
                <Stack.Screen name="you" />
                <Stack.Screen name="map" />
              </Stack>
              <SessionMascotHost />
              <MessageActionsHost />
            </BottomSheetModalProvider>
          </AppShell>
        </ReedConversationProvider>
      </WorkoutSessionRuntimeProvider>
    </ScreenBackdrop>
  );
}
