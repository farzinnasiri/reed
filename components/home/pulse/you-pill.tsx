import { Image, Pressable } from 'react-native';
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

  return (
    <Pressable
      accessibilityHint="Opens body, goals, training setup, and settings."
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
    </Pressable>
  );
}
