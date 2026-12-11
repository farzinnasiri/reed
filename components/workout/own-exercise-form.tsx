import Ionicons from '@expo/vector-icons/Ionicons';
import { BottomSheetScrollView } from '@gorhom/bottom-sheet';
import { useState, type ComponentProps } from 'react';
import { View } from 'react-native';
import { ChoiceChip, ChoiceChips } from '@/components/ui/choice-chip';
import { bareInputStyle, blurActiveElementOnWeb } from '@/components/ui/focus';
import { ReedButton } from '@/components/ui/reed-button';
import { ReedIconButton } from '@/components/ui/reed-icon-button';
import { ReedSheetHeader, useSheetFooterInset } from '@/components/ui/reed-sheet-header';
import { ReedSheetTextInput } from '@/components/ui/reed-sheet-input';
import { ReedText } from '@/components/ui/reed-text';
import { useReedTheme } from '@/design/provider';
import { cleanExerciseName, OWN_EXERCISE_HOW_MAX, OWN_EXERCISE_NAME_MAX, ownExerciseKinds, ownExerciseMuscles, ownExerciseProblem, type OwnExercise } from '@/domains/workout/own-exercises';
import { styles } from './workout-add-exercise-sheet.styles';

// Enough for nearly everything; the rest are one tap further.
const USUAL_KINDS = new Set(['weight', 'reps', 'hold', 'time', 'distance', 'count']);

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
  const [unit, setUnit] = useState(initial.unit ?? '');
  const [how, setHow] = useState(initial.how ?? '');
  const [showsAllKinds, setShowsAllKinds] = useState(!USUAL_KINDS.has(initial.kind));
  const [isDeleting, setIsDeleting] = useState(false);
  const { counts, isCardio, label: kindLabel } = ownExerciseKinds.find(option => option.value === kind) ?? ownExerciseKinds[0];
  const exercise: OwnExercise = {
    exerciseId: initial.exerciseId,
    how: how.trim() || undefined,
    kind,
    muscle: isCardio ? null : muscle,
    name: cleanExerciseName(name),
    unit: counts ? unit : undefined,
  };
  // Laps and drills may train nothing in particular, and Reed may have left it out.
  const needsMuscle = isNew && !isCardio && !counts && kind !== 'stretch';
  const canSave = ownExerciseProblem(exercise) === null && !(needsMuscle && muscle === null);
  const gutter = theme.spacing.gutter;

  const field = (input: ComponentProps<typeof ReedSheetTextInput>) => (
    <View style={[styles.searchShell, { backgroundColor: theme.colors.surfaceRaised }]}>
      <ReedSheetTextInput
        placeholderTextColor={String(theme.colors.inkMuted)}
        returnKeyType="done"
        selectionColor={String(theme.colors.accent)}
        style={[styles.searchInput, input.multiline ? styles.multiline : null, bareInputStyle, { color: theme.colors.ink, fontFamily: theme.typography.body.fontFamily }]}
        submitBehavior="blurAndSubmit"
        {...input}
      />
    </View>
  );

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
        {field({ accessibilityLabel: 'Exercise name', autoCapitalize: 'words', maxLength: OWN_EXERCISE_NAME_MAX, onChangeText: setName, placeholder: 'Name', value: name })}
        {isNew ? (
          <View style={{ gap: theme.spacing.sm }}>
            <ReedText variant="bodyStrong">Each set records</ReedText>
            <ChoiceChips>
              {ownExerciseKinds.filter(option => showsAllKinds || USUAL_KINDS.has(option.value)).map(option => (
                <ChoiceChip active={option.value === kind} key={option.value} label={option.label} onPress={() => setKind(option.value)} />
              ))}
              {showsAllKinds ? null : <ChoiceChip active={false} label="More" onPress={() => setShowsAllKinds(true)} />}
            </ChoiceChips>
            {counts ? field({ accessibilityLabel: 'What you count', autoCapitalize: 'none', maxLength: 20, onChangeText: setUnit, placeholder: 'What? Laps, rounds, attempts', value: unit }) : null}
          </View>
        ) : (
          <ReedText tone="muted" variant="caption">{counts && initial.unit ? `${kindLabel}: ${initial.unit}` : kindLabel}</ReedText>
        )}
        {field({ accessibilityLabel: 'How to do it', maxLength: OWN_EXERCISE_HOW_MAX, multiline: true, onChangeText: setHow, placeholder: 'How to do it (optional)', value: how })}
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
                onSave(exercise);
              }}
            />
          </View>
        </View>
      </View>
    </>
  );
}
