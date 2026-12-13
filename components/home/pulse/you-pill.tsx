import { Image, Pressable, View } from 'react-native';
import { useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { useFiveMinuteNow } from '../use-five-minute-now';
import { FloatingGlassBackdrop, useFloatingGlass } from '@/components/ui/floating-glass';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useUser } from '@clerk/expo';
import { getTapScaleStyle } from '@/design/motion';
import { useReedTheme } from '@/design/provider';

export const YOU_PILL_WIDTH = 48;
const YOU_PILL_HEIGHT = 52;

// Identity at the top right: an uploaded avatar, otherwise an unambiguous person icon.
export function YouPill({ onPress }: { onPress: () => void }) {
  const { theme } = useReedTheme();
  const { user } = useUser();
  const glass = useFloatingGlass();
  const now = useFiveMinuteNow();
  const hasProposal = (useQuery(api.journeys.getMap, { now })?.openProposals ?? 0) > 0;

  return (
    <Pressable
      accessibilityHint={hasProposal ? 'Your Map has a focus shift to review.' : 'Opens your Map, body, training setup and settings.'}
      accessibilityLabel="You"
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        {
          alignItems: 'center',
          backgroundColor: glass ? 'transparent' : theme.colors.surface,
          borderRadius: theme.radii.pill,
          height: YOU_PILL_HEIGHT,
          overflow: 'hidden',
          justifyContent: 'center',
          width: YOU_PILL_WIDTH,
        },
        getTapScaleStyle(pressed),
      ]}
    >
      {glass ? <FloatingGlassBackdrop radius={YOU_PILL_HEIGHT / 2} /> : null}
      {user?.hasImage ? (
        <Image source={{ uri: user.imageUrl }} style={{ width: 36, height: 36, borderRadius: theme.radii.pill }} />
      ) : (
        <Ionicons name="person-outline" color={String(theme.colors.inkSecondary)} size={20} />
      )}
      {hasProposal ? <View style={{ position: 'absolute', top: 7, right: 7, width: 7, height: 7, borderRadius: theme.radii.pill, backgroundColor: theme.colors.accent }} /> : null}
    </Pressable>
  );
}
