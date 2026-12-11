import Ionicons from '@expo/vector-icons/Ionicons';
import { BottomSheetScrollView } from '@gorhom/bottom-sheet';
import { useState } from 'react';
import { View } from 'react-native';
import { ChoiceChip, ChoiceChips } from '@/components/ui/choice-chip';
import { bareInputStyle, blurActiveElementOnWeb } from '@/components/ui/focus';
import { ReedButton } from '@/components/ui/reed-button';
import { ReedIconButton } from '@/components/ui/reed-icon-button';
import { ReedSheetHeader, useSheetFooterInset } from '@/components/ui/reed-sheet-header';
import { ReedSheetTextInput } from '@/components/ui/reed-sheet-input';
import { ReedText } from '@/components/ui/reed-text';
import { useReedTheme } from '@/design/provider';
import { cleanExerciseName, OWN_EXERCISE_NAME_MAX, ownExerciseKinds, ownExerciseMuscles, type OwnExercise } from '@/domains/workout/own-exercises';
import { styles } from './workout-add-exercise-sheet.styles';

/** An exercise the list doesn't have: what it is called, what each set records and what it trains. */
export function OwnExerciseForm({ initial, isNew, onBack, onDelete, onSave }: {
  initial: OwnExercise;
  isNew: boolean;
  onBack: () => void;
  onDelete: () => void;
  onSave: (exercise: OwnExercise) => void;
}) {
  const { theme } = useReedTheme();
  const footerInset = useSheetFooterInset();
  const [name, setName] = useState(initial.name);
  const [kind, setKind] = useState(initial.kind);
  const [muscle, setMuscle] = useState(initial.muscle);
  const [isDeleting, setIsDeleting] = useState(false);
  const { isCardio, label: kindLabel } = ownExerciseKinds.find(option => option.value === kind) ?? ownExerciseKinds[0];
  const canSave = cleanExerciseName(name).length > 0 && (isCardio || muscle !== null);
  const gutter = theme.spacing.gutter;

  return (
    <>
      <ReedSheetHeader
        inset
        leading={(
          <ReedIconButton accessibilityLabel="Back to exercises" onPress={onBack} variant="ghost">
            <Ionicons color={String(theme.colors.inkSecondary)} name="chevron-back" size={22} />
          </ReedIconButton>
        )}
        title={isNew ? 'New exercise' : 'Edit exercise'}
        titleVariant="headline"
      />
      <BottomSheetScrollView
        contentContainerStyle={{ gap: theme.spacing.lg, paddingBottom: theme.spacing.md, paddingHorizontal: gutter }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        style={styles.scroll}
      >
        <View style={[styles.searchShell, { backgroundColor: theme.colors.surfaceRaised }]}>
          <ReedSheetTextInput
            accessibilityLabel="Exercise name"
            autoCapitalize="words"
            maxLength={OWN_EXERCISE_NAME_MAX}
            onChangeText={setName}
            placeholder="Name"
            placeholderTextColor={String(theme.colors.inkMuted)}
            returnKeyType="done"
            selectionColor={String(theme.colors.accent)}
            style={[styles.searchInput, bareInputStyle, { color: theme.colors.ink, fontFamily: theme.typography.body.fontFamily }]}
            value={name}
          />
        </View>
        {isNew ? (
          <View style={{ gap: theme.spacing.sm }}>
            <ReedText variant="bodyStrong">Each set records</ReedText>
            <ChoiceChips>
              {ownExerciseKinds.map(option => (
                <ChoiceChip active={option.value === kind} key={option.value} label={option.label} onPress={() => setKind(option.value)} />
              ))}
            </ChoiceChips>
          </View>
        ) : (
          <ReedText tone="muted" variant="caption">{kindLabel}</ReedText>
        )}
        {isCardio ? null : (
          <View style={{ gap: theme.spacing.sm }}>
            <ReedText variant="bodyStrong">Main muscle</ReedText>
            <ChoiceChips>
              {ownExerciseMuscles.map(option => (
                <ChoiceChip active={option.value === muscle} key={option.value} label={option.label} onPress={() => setMuscle(option.value)} />
              ))}
            </ChoiceChips>
          </View>
        )}
      </BottomSheetScrollView>
      <View style={[styles.footer, { paddingBottom: footerInset, paddingHorizontal: gutter }]}>
        {isDeleting ? <ReedText tone="muted" variant="caption">It leaves the list. What you logged with it stays.</ReedText> : null}
        <View style={styles.footerActions}>
          {isNew ? null : (
            <ReedButton
              label={isDeleting ? 'Delete it' : 'Delete'}
              onPress={isDeleting ? onDelete : () => setIsDeleting(true)}
              variant={isDeleting ? 'ghost' : 'quiet'}
            />
          )}
          <View style={styles.footerPrimary}>
            <ReedButton
              disabled={!canSave}
              label={isNew ? 'Create and add' : 'Save'}
              onPress={() => {
                blurActiveElementOnWeb();
                onSave({ exerciseId: initial.exerciseId, kind, muscle: isCardio ? null : muscle, name: cleanExerciseName(name) });
              }}
            />
          </View>
        </View>
      </View>
    </>
  );
}
