import { useState } from 'react';
import { View } from 'react-native';
import { useMutation } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { ReedSheet } from '@/components/ui/reed-sheet';
import { ReedButton } from '@/components/ui/reed-button';
import { ReedText } from '@/components/ui/reed-text';
import { HapticPressable } from '@/components/ui/haptic-pressable';
import { useReedTheme } from '@/design/provider';
import { useUserOperation } from '@/lib/use-user-operation';
import * as haptics from '@/design/haptics';
import type { EndedSummary } from './use-workout-history';

export function SessionDeleteSheet({
  session,
  onClose,
  onDeleted,
}: {
  session: EndedSummary;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const { theme } = useReedTheme();
  const [open, setOpen] = useState(true);
  const remove = useMutation(api.liveSessions.deleteEndedSession);
  const operation = useUserOperation(
    'workout.history.delete',
    'Could not delete this session. Try again.',
  );
  async function deleteSession() {
    const result = await operation.run(() =>
      remove({ sessionId: session.sessionId }),
    );
    if (result.status === 'success') {
      haptics.saved();
      onDeleted();
      setOpen(false);
    }
  }
  return (
    <ReedSheet
      open={open}
      onDismiss={() => {
        onClose();
      }}
    >
      {/* Sized to its content: a confirmation has nothing to fill half a screen with. */}
      <View style={{ gap: theme.spacing.lg, paddingTop: theme.spacing.xs }}>
        <View style={{ gap: theme.spacing.xs }}>
          <ReedText variant="title">Delete this session?</ReedText>
          <ReedText tone="secondary">
            {session.presentation.title} ·{' '}
            {new Intl.DateTimeFormat('en', { dateStyle: 'full' }).format(
              session.startedAt,
            )}
          </ReedText>
        </View>
        <ReedText tone="muted" variant="caption">
          This removes the workout and its logged sets from your training
          history. Your conversation with Reed stays.
        </ReedText>
        <View style={{ gap: theme.spacing.xs }}>
        <HapticPressable
          accessibilityRole="button"
          accessibilityLabel="Confirm delete session"
          disabled={operation.isWorking}
          onPress={() => void deleteSession()}
          style={{
            backgroundColor: theme.colors.dangerFill,
            borderRadius: theme.radii.pill,
            minHeight: 52,
            justifyContent: 'center',
            alignItems: 'center',
          }}
        >
          <ReedText tone="danger" variant="bodyStrong">
            {operation.isWorking ? 'Deleting…' : 'Delete session'}
          </ReedText>
        </HapticPressable>
        {operation.errorMessage ? (
          <ReedText tone="danger" variant="caption">
            {operation.errorMessage}
          </ReedText>
        ) : null}
        <ReedButton
          label="Cancel"
          variant="quiet"
          disabled={operation.isWorking}
          onPress={() => setOpen(false)}
        />
        </View>
      </View>
    </ReedSheet>
  );
}
