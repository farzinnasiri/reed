import { memo, useRef, useState } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import Ionicons from '@expo/vector-icons/Ionicons';
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from 'react-native-gesture-handler/ReanimatedSwipeable';
import { HapticPressable } from '@/components/ui/haptic-pressable';
import { ReedText } from '@/components/ui/reed-text';
import { useReedTheme } from '@/design/provider';
import { reedWorkoutReviewMetrics } from '@/design/system';
import { SessionArtwork } from './session-artwork';
import { formatCompactDuration } from './session-time-format';
import type { EndedSummary } from './use-workout-history';

export const SessionHistoryRow = memo(function SessionHistoryRow({
  session,
  onOpen,
  onDelete,
}: {
  session: EndedSummary;
  onOpen: (id: EndedSummary['sessionId']) => void;
  onDelete: (session: EndedSummary) => void;
}) {
  const { theme } = useReedTheme();
  const swipe = useRef<SwipeableMethods>(null);
  const [swipeOpen, setSwipeOpen] = useState(false);
  // On web the mouse-up that ends a drag is also a click. Ignore it, or it would close the row it just opened.
  const dragging = useRef(false);
  // Read at press-in: the swipeable closes an open row on tap before `onPress` runs.
  const openAtPressIn = useRef(false);
  const isOpen = useRef(false);
  const settle = () => setTimeout(() => { dragging.current = false; }, 250);
  const { presentation } = session;
  const date = new Intl.DateTimeFormat('en', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(session.startedAt);
  const seconds =
    session.manualDurationSeconds ??
    Math.max(0, (session.endedAt - session.startedAt) / 1000);
  const review =
    session.manualDurationSeconds === undefined && seconds > 6 * 3600;
  const actions = () => {
    swipe.current?.close();
    onDelete(session);
  };
  return (
    <ReanimatedSwipeable
      ref={swipe}
      containerStyle={{ overflow: 'hidden', borderRadius: theme.radii.md }}
      overshootRight={false}
      onSwipeableOpenStartDrag={() => { dragging.current = true; }}
      onSwipeableCloseStartDrag={() => { dragging.current = true; }}
      onSwipeableWillOpen={() => { isOpen.current = true; setSwipeOpen(true); settle(); }}
      onSwipeableWillClose={() => { isOpen.current = false; setSwipeOpen(false); settle(); }}
      rightThreshold={reedWorkoutReviewMetrics.swipeAction / 2}
      renderRightActions={(_progress, translation) => (
        <DeleteReveal translation={translation}>
        <HapticPressable
          systemSwitch={false}
          accessibilityRole="button"
          disabled={!swipeOpen}
          accessibilityElementsHidden={!swipeOpen}
          aria-hidden={!swipeOpen}
          accessibilityLabel={`Delete ${presentation.title} from ${date}`}
          onPress={actions}
          style={{
            width: reedWorkoutReviewMetrics.swipeAction,
            alignItems: 'center',
            justifyContent: 'center',
            gap: theme.spacing.xxs,
            backgroundColor: theme.colors.dangerFill,
          }}
        >
          <Ionicons
            name="trash-outline"
            color={String(theme.colors.dangerInk)}
            size={20}
          />
          <ReedText tone="danger" variant="caption">
            Delete
          </ReedText>
        </HapticPressable>
        </DeleteReveal>
      )}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          backgroundColor: theme.colors.canvas,
          borderRadius: theme.radii.md,
        }}
      >
        <HapticPressable
          systemSwitch={false}
          accessibilityRole="button"
          accessibilityLabel={`Open ${presentation.title}, ${date}`}
          accessibilityHint="Opens workout details. Swipe left to reveal Delete."
          accessibilityActions={[{ name: 'delete', label: 'Delete workout' }]}
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === 'delete') actions();
          }}
          onPressIn={() => { openAtPressIn.current = isOpen.current; }}
          onPress={() => {
            if (dragging.current) return;
            if (openAtPressIn.current) swipe.current?.close();
            else onOpen(session.sessionId);
          }}
          // No press scale: a press that turns into a swipe would shrink the row and show the
          // Delete action around its edges. The row only tints, and not while Delete is out.
          style={({ pressed, hovered }) => ({
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            gap: theme.spacing.sm,
            paddingVertical: theme.spacing.md,
            paddingHorizontal: theme.spacing.xs,
            backgroundColor:
              !swipeOpen && (pressed || hovered)
                ? theme.colors.surfaceRaised
                : theme.colors.canvas,
          })}
        >
          <SessionArtwork category={presentation.category} />
          <View style={{ flex: 1, gap: theme.spacing.xxs, minWidth: 0 }}>
            <ReedText variant="bodyStrong" numberOfLines={2}>
              {presentation.title}
            </ReedText>
            <ReedText tone="secondary" variant="caption" numberOfLines={1}>
              {date} · {formatCompactDuration(seconds)}
            </ReedText>
            <ReedText
              tone={review ? 'danger' : 'muted'}
              variant="caption"
              numberOfLines={2}
            >
              {review
                ? 'Review duration'
                : presentation.sets
                  ? `${presentation.sets} ${presentation.sets === 1 ? 'set' : 'sets'}${presentation.areas.length ? ` · ${presentation.areas.slice(0, 3).join(' · ')}` : ''}`
                  : 'No sets logged'}
            </ReedText>
          </View>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: theme.spacing.xxs,
            }}
          >
            <ReedText variant="micro" tone="accent">
              View
            </ReedText>
            <Ionicons
              name="chevron-forward"
              size={16}
              color={String(theme.colors.accentInk)}
            />
          </View>
        </HapticPressable>
      </View>
    </ReanimatedSwipeable>
  );
});

function DeleteReveal({ translation, children }: { translation: SharedValue<number>; children: React.ReactNode }) {
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: Math.max(0, translation.value + reedWorkoutReviewMetrics.swipeAction) }] }));
  return <Animated.View style={[{ width: reedWorkoutReviewMetrics.swipeAction, flexDirection: 'row' }, style]}>{children}</Animated.View>;
}
