import * as haptics from '@/design/haptics';
import * as sounds from '@/design/sounds';
import Ionicons from '@expo/vector-icons/Ionicons';
import { BottomSheetFlatList, BottomSheetScrollView } from '@gorhom/bottom-sheet';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMutation, usePaginatedQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { ReedButton } from '@/components/ui/reed-button';
import { ReedIconButton } from '@/components/ui/reed-icon-button';
import { ReedInput } from '@/components/ui/reed-input';
import { ReedSheet } from '@/components/ui/reed-sheet';
import { ReedSheetTextInput } from '@/components/ui/reed-sheet-input';
import { ReedSheetCloseButton, ReedSheetHeader } from '@/components/ui/reed-sheet-header';
import { ReedText } from '@/components/ui/reed-text';
import { bareInputStyle, blurActiveElementOnWeb } from '@/components/ui/focus';
import { HapticPressable } from '@/components/ui/haptic-pressable';
import { useReedTheme } from '@/design/provider';
import { reedRadii } from '@/design/system';
import { getTapScaleStyle } from '@/design/motion';
import { useUserOperation } from '@/lib/use-user-operation';

// One height for the form and the exercise picker, so choosing an exercise never resizes the sheet.
const SHEET_FRACTION = 0.9;

type MetricKind =
  | 'exerciseMaxLoadKg'
  | 'exerciseTotalReps'
  | 'exerciseBestHoldSeconds'
  | 'exerciseTotalDurationSeconds'
  | 'cardioDistanceMeters'
  | 'cardioDurationSeconds'
  | 'trainingDays';
type Cadence = 'daily' | 'weekly' | 'total';

type ExerciseItem = {
  _id: Id<'exerciseCatalog'>;
  name: string;
  recipeKey: string | null;
};

/** A journey's one number ("Bench 100 kg"), or a commitment that counts itself ("4 training days a week"). */
export type GoalSheetMode = { kind: 'journey'; slug: string; journeyTitle: string } | { kind: 'commitment' };

const MAX_COMMITMENT_DAYS = 90;

const metricOptions: Array<{ kind: MetricKind; label: string; unit: string; requiresExercise: boolean; journey: boolean }> = [
  { kind: 'exerciseMaxLoadKg', label: 'Load', unit: 'kg', requiresExercise: true, journey: true },
  { kind: 'exerciseTotalReps', label: 'Reps', unit: 'reps', requiresExercise: true, journey: true },
  { kind: 'exerciseBestHoldSeconds', label: 'Hold', unit: 'sec', requiresExercise: true, journey: true },
  { kind: 'exerciseTotalDurationSeconds', label: 'Exercise time', unit: 'sec', requiresExercise: true, journey: true },
  { kind: 'cardioDistanceMeters', label: 'Distance', unit: 'm', requiresExercise: true, journey: true },
  { kind: 'cardioDurationSeconds', label: 'Cardio time', unit: 'sec', requiresExercise: true, journey: true },
  { kind: 'trainingDays', label: 'Training days', unit: 'days', requiresExercise: false, journey: false },
];

function localIsoDay(at: Date) {
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
}

/** The last day of a window that starts today and lasts `days` days. */
function endDayAfter(days: number) {
  const end = new Date();
  end.setDate(end.getDate() + days - 1);
  return localIsoDay(end);
}

/**
 * Sets what a person works toward, counted from what they log. On a journey it is the one number
 * the journey tracks, best effort since today (an end day is optional). As a commitment it is a
 * daily or weekly dose or a running total, for at most 90 days; it counts itself, so there is no
 * +1 to tap.
 */
export function GoalSheet({ mode, onClose }: { mode: GoalSheetMode | null; onClose: () => void }) {
  const { theme } = useReedTheme();
  const setJourneyTarget = useMutation(api.journeys.setJourneyTarget);
  const createCountedCommitment = useMutation(api.commitments.createCountedCommitment);
  const insets = useSafeAreaInsets();
  const visible = mode !== null;
  const isJourney = mode?.kind === 'journey';
  const submission = useUserOperation(isJourney ? 'journey.target.set' : 'commitment.counted.create', 'Could not save that. Check your connection and try again.');
  const [isExercisePickerOpen, setIsExercisePickerOpen] = useState(false);
  const [exerciseSearchText, setExerciseSearchText] = useState('');
  const [committedExerciseSearchText, setCommittedExerciseSearchText] = useState('');
  const search = usePaginatedQuery(
    api.exerciseCatalog.searchForPicker,
    visible && isExercisePickerOpen
      ? {
          query: committedExerciseSearchText || undefined,
        }
      : 'skip',
    { initialNumItems: 40 },
  );
  const exercises = useMemo(() => dedupeExercises(search.results as ExerciseItem[]), [search.results]);
  const { loadMore } = search;
  const fillingShortPageRef = useRef(false);
  useEffect(() => {
    fillingShortPageRef.current = false;
  }, [committedExerciseSearchText]);
  useEffect(() => {
    if (search.status !== 'CanLoadMore') {
      fillingShortPageRef.current = false;
      return;
    }
    // A filtered page can add one match and still be short. Keep reading until it fills.
    if (search.results.length >= 40 || fillingShortPageRef.current) return;
    fillingShortPageRef.current = true;
    loadMore(40);
  }, [loadMore, search.results.length, search.status]);
  const [metricKind, setMetricKind] = useState<MetricKind>('exerciseMaxLoadKg');
  const [cadence, setCadence] = useState<Cadence>('weekly');
  const [exerciseId, setExerciseId] = useState<Id<'exerciseCatalog'> | null>(null);
  const [selectedExerciseName, setSelectedExerciseName] = useState<string | null>(null);
  const [threshold, setThreshold] = useState('');
  const [days, setDays] = useState('');
  const options = metricOptions.filter(option => !isJourney || option.journey);
  const metric = options.find(option => option.kind === metricKind) ?? options[0];
  const title = buildTitle({ cadence, exerciseName: selectedExerciseName ?? undefined, isJourney, metric, threshold });
  const dayCount = Math.round(Number(days));
  const daysValid = isJourney
    ? days.trim() === '' || (Number.isFinite(dayCount) && dayCount >= 1 && dayCount <= 3650)
    : Number.isFinite(dayCount) && dayCount >= 1 && dayCount <= MAX_COMMITMENT_DAYS;
  const canSave = Number.isFinite(Number(threshold)) && Number(threshold) > 0 && daysValid && (!metric.requiresExercise || exerciseId);

  useEffect(() => {
    if (!visible || !isExercisePickerOpen) {
      return;
    }
    const timeout = setTimeout(() => setCommittedExerciseSearchText(exerciseSearchText.trim()), 180);
    return () => clearTimeout(timeout);
  }, [exerciseSearchText, isExercisePickerOpen, visible]);

  // A fresh form each time it opens (set while rendering, not in an effect): a journey number
  // defaults to load, a commitment to training days a week for four weeks.
  const [openedFor, setOpenedFor] = useState<GoalSheetMode | null>(null);
  if (mode !== openedFor) {
    setOpenedFor(mode);
    if (mode) {
      setMetricKind(mode.kind === 'journey' ? 'exerciseMaxLoadKg' : 'trainingDays');
      setCadence('weekly');
      setExerciseId(null);
      setSelectedExerciseName(null);
      setThreshold('');
      setDays(mode.kind === 'journey' ? '' : '28');
      setIsExercisePickerOpen(false);
    }
  }

  async function save() {
    if (!mode || !canSave || submission.isWorking) return;
    const result = await submission.run(async () => {
      const rule = {
        exerciseCatalogId: metric.requiresExercise ? exerciseId : null,
        metricKind: metric.kind,
        threshold: Number(threshold),
        thresholdUnit: metric.unit,
      };
      if (mode.kind === 'journey') {
        await setJourneyTarget({ slug: mode.slug, title, rule: { ...rule, cadence: 'once' }, ...(days.trim() ? { endsOn: endDayAfter(dayCount) } : {}) });
      } else {
        await createCountedCommitment({ title, dose: title, rule: { ...rule, cadence }, endsOn: endDayAfter(dayCount) });
      }
      haptics.saved();
      sounds.saved();
      closeSheet();
    });
    if (result.status === 'error') haptics.warning();
  }

  function closeSheet() {
    blurActiveElementOnWeb();
    onClose();
  }

  function openExercisePicker() {
    blurActiveElementOnWeb();
    setIsExercisePickerOpen(true);
  }

  function closeExercisePicker() {
    blurActiveElementOnWeb();
    setIsExercisePickerOpen(false);
  }

  function selectExercise(id: Id<'exerciseCatalog'>) {
    blurActiveElementOnWeb();
    setExerciseId(id);
    setSelectedExerciseName(exercises.find((exercise) => exercise._id === id)?.name ?? null);
    setIsExercisePickerOpen(false);
  }

  const gutter = theme.spacing.gutter;

  return (
    <ReedSheet
      heightFraction={SHEET_FRACTION}
      onBack={isExercisePickerOpen ? closeExercisePicker : undefined}
      onDismiss={() => {
        setIsExercisePickerOpen(false);
        onClose();
      }}
      open={visible}
    >
      <View style={styles.sheet}>
        {isExercisePickerOpen ? (
          <>
            <ReedSheetHeader
              inset
              leading={(
                <ReedIconButton accessibilityLabel="Back" onPress={closeExercisePicker} variant="ghost">
                  <Ionicons color={String(theme.colors.inkSecondary)} name="chevron-back" size={22} />
                </ReedIconButton>
              )}
              title="Choose exercise"
              titleVariant="headline"
            />

            <View style={{ paddingHorizontal: gutter }}>
              <View style={[styles.searchShell, { backgroundColor: theme.colors.surfaceRaised }]}>
                <Ionicons color={String(theme.colors.inkMuted)} name="search" size={16} />
                <ReedSheetTextInput
                  accessibilityLabel="Search exercises"
                  autoCapitalize="none"
                  autoCorrect={false}
                  onChangeText={setExerciseSearchText}
                  placeholder="Search exercises"
                  placeholderTextColor={String(theme.colors.inkMuted)}
                  selectionColor={String(theme.colors.accent)}
                  style={[styles.searchInput, bareInputStyle, { color: theme.colors.ink, fontFamily: theme.typography.body.fontFamily }]}
                  value={exerciseSearchText}
                />
              </View>
            </View>

            <BottomSheetFlatList
              contentContainerStyle={StyleSheet.flatten([styles.pickerContent, { paddingBottom: insets.bottom + theme.spacing.md, paddingHorizontal: gutter }])}
              data={exercises}
              initialNumToRender={12}
              keyboardShouldPersistTaps="handled"
              keyExtractor={(exercise: ExerciseItem) => exercise._id}
              ListEmptyComponent={<ReedText tone="muted" variant="caption">No exercises found.</ReedText>}
              maxToRenderPerBatch={8}
              onEndReached={search.status === 'CanLoadMore' ? () => loadMore(40) : undefined}
              onEndReachedThreshold={0.6}
              renderItem={({ item: exercise }: { item: ExerciseItem }) => {
                const selected = exercise._id === exerciseId;
                return (
                  <HapticPressable
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    feedback={!selected}
                    onPress={() => selectExercise(exercise._id)}
                    style={({ pressed }) => [styles.exerciseResultRow, { borderBottomColor: theme.colors.line }, getTapScaleStyle(pressed)]}
                  >
                    <ReedText numberOfLines={1} style={styles.exercisePickerCopy} variant="bodyStrong">{exercise.name}</ReedText>
                    {selected ? <Ionicons color={String(theme.colors.accentInk)} name="checkmark-circle" size={22} /> : null}
                  </HapticPressable>
                );
              }}
              showsVerticalScrollIndicator={false}
              style={styles.scroll}
              windowSize={7}
            />
          </>
        ) : (
          <>
            <ReedSheetHeader
              inset
              subtitle={isJourney ? `The one number ${mode.journeyTitle} tracks, counted from your logs.` : 'Counts itself from what you log. Up to 90 days.'}
              title={isJourney ? 'Track a number' : 'Count something'}
              trailing={<ReedSheetCloseButton accessibilityLabel="Close" onPress={closeSheet} />}
            />
            <BottomSheetScrollView
              contentContainerStyle={StyleSheet.flatten([styles.creatorStack, { paddingHorizontal: gutter }])}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              style={styles.scroll}
            >
              <ReedText variant="bodyStrong">Measure</ReedText>
              <View style={styles.optionWrap}>
                {options.map((option) => (
                  <Choice
                    key={option.kind}
                    active={metric.kind === option.kind}
                    label={option.label}
                    onPress={() => {
                      setMetricKind(option.kind);
                      if (!option.requiresExercise) {
                        setExerciseId(null);
                        setSelectedExerciseName(null);
                      }
                    }}
                  />
                ))}
              </View>
              {metric.requiresExercise ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={openExercisePicker}
                  style={({ pressed }) => [styles.exercisePickerButton, { backgroundColor: theme.colors.surfaceRaised }, getTapScaleStyle(pressed)]}
                >
                  <View style={styles.exercisePickerCopy}>
                    <ReedText numberOfLines={1} variant="bodyStrong">{selectedExerciseName ?? 'Choose exercise'}</ReedText>
                    <ReedText tone="muted" variant="caption">The same lift on other equipment counts too.</ReedText>
                  </View>
                  <Ionicons color={String(theme.colors.inkMuted)} name="chevron-forward" size={18} />
                </Pressable>
              ) : null}
              {!isJourney ? (
                <View style={styles.optionWrap}>
                  {(['weekly', 'daily', 'total'] as Cadence[]).map((item) => (
                    <Choice key={item} active={cadence === item} label={cadenceLabel(item)} onPress={() => setCadence(item)} />
                  ))}
                </View>
              ) : null}
              <ReedInput
                keyboardType="numeric"
                label={isJourney ? `Target (${metric.unit})` : `${cadence === 'total' ? 'In total' : cadence === 'daily' ? 'Each day' : 'Each week'} (${metric.unit})`}
                onChangeText={setThreshold}
                value={threshold}
              />
              <ReedInput
                keyboardType="numeric"
                label={isJourney ? 'By, in days from today (optional)' : 'For how many days (1 to 90)'}
                onChangeText={setDays}
                value={days}
              />
              {title ? (
                <View style={[styles.preview, { backgroundColor: theme.colors.surfaceRaised }]}>
                  <ReedText variant="bodyStrong">{title}</ReedText>
                  {!daysValid && days.trim() ? <ReedText tone="danger" variant="caption">{isJourney ? 'Pick a day within ten years.' : 'A commitment runs 1 to 90 days.'}</ReedText> : null}
                </View>
              ) : null}
            </BottomSheetScrollView>
            <View style={[styles.sheetFooter, { paddingBottom: insets.bottom + theme.spacing.md, paddingHorizontal: gutter }]}>
              {submission.errorMessage ? (
                <ReedText accessibilityLiveRegion="polite" tone="danger" variant="caption">{submission.errorMessage}</ReedText>
              ) : null}
              <ReedButton hapticTap
                disabled={!canSave || submission.isWorking}
                label={submission.isWorking ? 'Saving…' : isJourney ? 'Track it' : 'Start counting'}
                onPress={save}
              />
            </View>
          </>
        )}
      </View>
    </ReedSheet>
  );
}

function dedupeExercises(exercises: ExerciseItem[]) {
  const seen = new Set<string>();
  return exercises.filter((exercise) => {
    if (seen.has(exercise._id)) return false;
    seen.add(exercise._id);
    return true;
  });
}

function Choice({ active, label, onPress }: { active: boolean; label: string; onPress: () => void }) {
  const { theme } = useReedTheme();
  return (
    <HapticPressable
      feedback={!active}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      style={({ pressed }) => [
        styles.choice,
        { backgroundColor: active ? theme.colors.accentSoft : theme.colors.surfaceRaised },
        getTapScaleStyle(pressed),
      ]}
    >
      <ReedText ellipsizeMode="tail" numberOfLines={1} style={styles.choiceLabel} tone={active ? 'accent' : 'secondary'} variant="bodyStrong">
        {label}
      </ReedText>
    </HapticPressable>
  );
}

function buildTitle({ cadence, exerciseName, isJourney, metric, threshold }: {
  cadence: Cadence;
  exerciseName?: string;
  isJourney: boolean;
  metric: { label: string; unit: string; requiresExercise: boolean };
  threshold: string;
}) {
  const amount = Number(threshold);
  if (!Number.isFinite(amount) || amount <= 0) return '';
  if (metric.requiresExercise && !exerciseName) return '';
  const value = `${threshold.trim()} ${metric.unit}`;
  const subject = metric.requiresExercise ? exerciseName : 'Train';
  if (isJourney) return `${subject} ${value}`;
  if (cadence === 'daily') return `${subject} ${value} a day`;
  if (cadence === 'weekly') return `${subject} ${value} a week`;
  return `${subject} ${value} in total`;
}

function cadenceLabel(cadence: Cadence) {
  return cadence === 'total' ? 'Total' : cadence === 'daily' ? 'Daily' : 'Weekly';
}

const styles = StyleSheet.create({
  sheet: { flex: 1, gap: 12, minHeight: 0 },
  scroll: { flex: 1, minHeight: 0 },
  choice: {
    alignItems: 'center',
    borderRadius: reedRadii.pill,
    justifyContent: 'center',
    maxWidth: '100%',
    minHeight: 40,
    minWidth: 0,
    paddingHorizontal: 16,
  },
  choiceLabel: { maxWidth: '100%', minWidth: 0, textAlign: 'center' },
  creatorStack: { gap: 14, paddingBottom: 16, paddingTop: 4 },
  exercisePickerButton: {
    alignItems: 'center',
    borderRadius: reedRadii.md,
    flexDirection: 'row',
    gap: 12,
    justifyContent: 'space-between',
    minHeight: 56,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  exercisePickerCopy: { flex: 1, gap: 2 },
  exerciseResultRow: {
    alignItems: 'center',
    borderBottomWidth: 1,
    flexDirection: 'row',
    gap: 12,
    justifyContent: 'space-between',
    minHeight: 52,
    paddingVertical: 12,
  },
  optionWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pickerContent: { paddingTop: 4 },
  preview: { borderRadius: reedRadii.md, gap: 4, padding: 16 },
  sheetFooter: { gap: 8, paddingTop: 8 },
  searchInput: { flex: 1, fontSize: 15.5, minHeight: 48, padding: 0 },
  searchShell: {
    alignItems: 'center',
    borderRadius: reedRadii.md,
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 14,
  },
});
