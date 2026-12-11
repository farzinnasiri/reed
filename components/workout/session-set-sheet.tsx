import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useMutation } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { HapticPressable } from '@/components/ui/haptic-pressable';
import { ReedButton } from '@/components/ui/reed-button';
import { ReedSheet } from '@/components/ui/reed-sheet';
import { ReedSheetHeader } from '@/components/ui/reed-sheet-header';
import { ReedSheetTextInput } from '@/components/ui/reed-sheet-input';
import { ReedText } from '@/components/ui/reed-text';
import * as haptics from '@/design/haptics';
import { useReedTheme } from '@/design/provider';
import { reedRadii } from '@/design/system';
import { draftSetMetrics, parseSetDraft } from '@/domains/workout/set-draft';
import { formatMetricLabel } from '@/domains/workout/metric-formatting';
import { getRecipeFieldDefinitions, isDurationField } from '@/domains/workout/recipes';
import { useUserOperation } from '@/lib/use-user-operation';
import type { TimelineRow, TimelineSet } from './workout-surface.types';

export type EditedSet = { exercise: TimelineRow; set: TimelineSet | null };

/** Corrects, removes or adds one set of a finished workout. */
export function SessionSetSheet({ edited, onClose }: { edited: EditedSet; onClose: () => void }) {
  const { exercise, set } = edited;
  const { theme } = useReedTheme();
  const [open, setOpen] = useState(true);
  const fields = getRecipeFieldDefinitions(exercise.recipeKey, exercise.countUnit);
  const [draft, setDraft] = useState(() => draftSetMetrics(exercise.recipeKey, (set ?? exercise.sets.at(-1))?.metrics ?? null, exercise.countUnit));
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const updateSet = useMutation(api.liveSessions.updateSet);
  const deleteSet = useMutation(api.liveSessions.deleteSet);
  const addSet = useMutation(api.liveSessions.addSetToEndedSession);
  const operation = useUserOperation('workout.history.set', 'Could not save this set. Try again.');

  async function run(action: () => Promise<unknown>) {
    const result = await operation.run(action);
    if (result.status !== 'success') return;
    haptics.saved();
    setOpen(false);
  }

  function save() {
    const metrics = parseSetDraft(exercise.recipeKey, draft, exercise.countUnit);
    void run(() => set
      ? updateSet({ metrics, setLogId: set.setLogId, setOutcomeDetails: set.setOutcomeDetails ?? undefined, warmup: set.warmup })
      : addSet({ metrics, sessionExerciseId: exercise.sessionExerciseId }));
  }

  const input = (key: string, label: string, decimal: boolean) => (
    <View key={key} style={styles.field}>
      <ReedText tone="muted" variant="caption">{label}</ReedText>
      <ReedSheetTextInput
        accessibilityLabel={label}
        keyboardType={decimal ? 'decimal-pad' : 'number-pad'}
        maxLength={7}
        onChangeText={text => setDraft(current => ({ ...current, [key]: text }))}
        selectTextOnFocus
        selectionColor={String(theme.colors.accent)}
        style={[styles.input, { backgroundColor: theme.colors.surfaceRaised, color: theme.colors.ink, fontFamily: theme.typography.bodyStrong.fontFamily }]}
        value={draft[key] ?? ''}
      />
    </View>
  );

  return (
    <ReedSheet onDismiss={onClose} open={open}>
      <View style={{ gap: theme.spacing.lg }}>
        <ReedSheetHeader subtitle={exercise.exerciseName} title={set ? `Set ${set.setNumber}` : 'Add a set'} />
        {fields.map(field => isDurationField(field) ? (
          <View key={field.key} style={styles.row}>
            {input(`${field.key}:minutes`, `${field.group ? `${field.group === 'left' ? 'Left' : 'Right'} minutes` : 'Minutes'}`, false)}
            {input(`${field.key}:seconds`, `${field.group ? `${field.group === 'left' ? 'Left' : 'Right'} seconds` : 'Seconds'}`, false)}
          </View>
        ) : (
          <View key={field.key} style={styles.row}>
            {input(field.key, field.unit && !formatMetricLabel(field).includes('(') ? `${formatMetricLabel(field)} (${field.unit})` : formatMetricLabel(field), !Number.isInteger(field.step))}
          </View>
        ))}
        <View style={{ gap: theme.spacing.xs }}>
          {operation.errorMessage ? <ReedText tone="danger" variant="caption">{operation.errorMessage}</ReedText> : null}
          <ReedButton disabled={operation.isWorking} label={operation.isWorking ? 'Saving…' : 'Save set'} onPress={save} />
          {set ? (
            <HapticPressable
              accessibilityLabel={confirmingDelete ? 'Confirm delete set' : 'Delete set'}
              accessibilityRole="button"
              disabled={operation.isWorking}
              onPress={() => {
                if (!confirmingDelete) { setConfirmingDelete(true); return; }
                void run(() => deleteSet({ setLogId: set.setLogId }));
              }}
              style={styles.delete}
            >
              <ReedText tone="danger" variant="bodyStrong">{confirmingDelete ? 'Tap again to delete' : 'Delete set'}</ReedText>
            </HapticPressable>
          ) : null}
        </View>
      </View>
    </ReedSheet>
  );
}

const styles = StyleSheet.create({
  delete: { alignItems: 'center', justifyContent: 'center', minHeight: 44 },
  field: { flex: 1, gap: 6, minWidth: 0 },
  input: { borderRadius: reedRadii.md, fontSize: 18, minHeight: 52, paddingHorizontal: 16, width: '100%' },
  row: { flexDirection: 'row', gap: 12 },
});
