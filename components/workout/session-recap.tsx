import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { MascotController } from '@/components/reed/mascot';
import { HapticPressable } from '@/components/ui/haptic-pressable';
import { ReedButton } from '@/components/ui/reed-button';
import { ReedText } from '@/components/ui/reed-text';
import { getTapScaleStyle } from '@/design/motion';
import { useReedTheme } from '@/design/provider';
import type { Id } from '@/convex/_generated/dataModel';
import type { SessionPresentation } from '@/domains/workout/session-presentation';
import { sessionHeadline } from './session-headline';
import { SessionArtwork } from './session-artwork';
import { WorkoutPhoto } from './workout-photo';
import { ExerciseImage } from './exercise-image';
import { SessionNotesRow } from './session-notes-row';
import { formatClockTime, formatCompactDuration } from './session-time-format';
import { styles } from './session-recap.styles';
import { SessionSetSheet, type EditedSet } from './session-set-sheet';
import { SessionStats } from './session-stats';
import { SessionBreakdown } from './session-breakdown';
import { pickRecapLine } from './sessions-copy';
import type { SessionInsightsValue } from './workout-session-insights';
import { WorkoutTimingRows, type SaveTiming, type WorkoutTiming } from './workout-duration';
import type { TimelineRow, TimelineSet } from './workout-surface.types';

type Props = {
  celebrate: boolean;
  contentTopInset: number;
  mascotController: MascotController;
  seed: number;
  sessionId: Id<'liveSessions'>;
  data: {
    presentation: SessionPresentation;
    dateLabel: string;
    durationFallback: string;
    notes: string;
    minutes: number;
    lastSetAt: number | null;
    suggestedSeconds: number | null;
    timeline: TimelineRow[];
    timing: WorkoutTiming;
  };
  insightState: {
    value: SessionInsightsValue | null;
    error: string | null;
    loading: boolean;
  };
  actions: {
    openNotes: () => void;
    applyDuration: (seconds: number) => void;
    isApplyingDuration: boolean;
    saveTiming: SaveTiming;
    /** Absent while another workout is in progress. */
    repeat: (() => void) | null;
  };
};

export function SessionRecap({
  celebrate,
  contentTopInset,
  mascotController,
  seed,
  sessionId,
  data,
  insightState,
  actions,
}: Props) {
  const { theme } = useReedTheme();
  const insets = useSafeAreaInsets();
  const {
    presentation,
    dateLabel,
    durationFallback,
    notes,
    minutes,
    lastSetAt,
    suggestedSeconds,
    timeline,
    timing,
  } = data;
  const insights = insightState.value;
  const headline = useMemo(
    () => (insights ? sessionHeadline(insights.summary) : null),
    [insights],
  );
  const said = pickRecapLine(
    { prCount: headline?.prCount ?? 0, sets: presentation.sets, minutes },
    seed,
  );
  const [editedSet, setEditedSet] = useState<EditedSet | null>(null);
  const [expandedExercise, setExpandedExercise] = useState<string | null>(null);
  const prExercises = insights?.fullInsights.performance.prExercises ?? [];
  const firstRecord = timeline.find((row) =>
    prExercises.includes(row.exerciseName),
  );
  const topSets = new Map(
    [...(insights?.fullInsights.performance.topSets ?? [])]
      .reverse()
      .map((entry) => [entry.exerciseName, entry.summary]),
  );
  useEffect(() => {
    if (celebrate) mascotController.react(said.face, 5000);
  }, [celebrate, mascotController, said.face]);

  return (
    <>
    <ScrollView
      contentContainerStyle={[
        styles.content,
        {
          paddingBottom: insets.bottom + theme.spacing.xl,
          paddingTop: contentTopInset,
        },
      ]}
      showsVerticalScrollIndicator={false}
      style={styles.scroll}
    >
      {celebrate ? (
        <View
          style={[
            styles.suggestion,
            { backgroundColor: theme.colors.surfaceRaised },
          ]}
        >
          <Ionicons name="checkmark-circle" size={22} color={String(theme.colors.accentInk)} />
          <View style={styles.suggestionCopy}>
            <ReedText variant="bodyStrong">Workout saved</ReedText>
            <ReedText tone="secondary" variant="caption">
              {said.text}
            </ReedText>
          </View>
        </View>
      ) : null}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: theme.spacing.md,
        }}
      >
        <View style={{ flex: 1, gap: theme.spacing.xs, minWidth: 0 }}>
          <ReedText tone="secondary" variant="caption">
            {dateLabel}
          </ReedText>
          <ReedText variant="display">{presentation.title}</ReedText>
          {/* The set count is the stat right below, so this line only names what was trained. */}
          {presentation.areas.length ? (
            <ReedText tone="muted" variant="caption">
              {presentation.areas.join(' · ')}
            </ReedText>
          ) : null}
        </View>
        <SessionArtwork category={presentation.category} />
      </View>
      <SessionStats
        duration={
          <WorkoutTimingRows fallback={durationFallback} save={actions.saveTiming} timing={timing} />
        }
        headline={headline}
        setsFallback={presentation.sets}
      />
      {suggestedSeconds !== null && lastSetAt !== null ? (
        <View
          style={[
            styles.suggestion,
            { backgroundColor: theme.colors.surfaceRaised },
          ]}
        >
          <View style={styles.suggestionCopy}>
            <ReedText variant="bodyStrong">Forgot to stop the clock?</ReedText>
            <ReedText tone="secondary" variant="caption">
              Last set at {formatClockTime(lastSetAt)}. Recorded time:{' '}
              {durationFallback}.
            </ReedText>
          </View>
          <ReedButton
            disabled={actions.isApplyingDuration}
            label={`Use ${formatCompactDuration(suggestedSeconds)}`}
            onPress={() => actions.applyDuration(suggestedSeconds)}
            variant="soft"
          />
        </View>
      ) : null}
      {firstRecord ? (
        <HapticPressable
          accessibilityRole="button"
          accessibilityLabel={`${expandedExercise === firstRecord.sessionExerciseId ? 'Hide' : 'Show'} personal record for ${firstRecord.exerciseName}`}
          accessibilityState={{ expanded: expandedExercise === firstRecord.sessionExerciseId }}
          onPress={() => setExpandedExercise(current => current === firstRecord.sessionExerciseId ? null : firstRecord.sessionExerciseId)}
          style={{
            flexDirection: 'row',
            gap: theme.spacing.sm,
            alignItems: 'center',
            paddingVertical: theme.spacing.sm,
          }}
        >
          <Ionicons
            name="trophy-outline"
            size={20}
            color={String(theme.colors.accentInk)}
          />
          <View style={{ flex: 1, gap: theme.spacing.xxs, minWidth: 0 }}>
            <ReedText tone="accent" variant="bodyStrong">
              {firstRecord.exerciseName} · new best
            </ReedText>
            <ReedText tone="secondary" variant="caption">
              {topSets.has(firstRecord.exerciseName)
                ? `Top set · ${topSets.get(firstRecord.exerciseName)}`
                : 'Open the exercise to review your sets'}
            </ReedText>
          </View>
          <Ionicons
            name={expandedExercise === firstRecord.sessionExerciseId ? 'chevron-up' : 'chevron-down'}
            size={16}
            color={String(theme.colors.accentInk)}
          />
        </HapticPressable>
      ) : null}
      <View style={styles.section}>
        <ReedText variant="headline">Exercises</ReedText>
        {timeline.map((row) => (
          <RecapExercise
            key={row.sessionExerciseId}
            row={row}
            bestSet={topSets.get(row.exerciseName) ?? null}
            isRecord={prExercises.includes(row.exerciseName)}
            expanded={expandedExercise === row.sessionExerciseId}
            onEditSet={set => setEditedSet({ exercise: row, set })}
            onToggle={() =>
              setExpandedExercise((current) =>
                current === row.sessionExerciseId
                  ? null
                  : row.sessionExerciseId,
              )
            }
          />
        ))}
      </View>
      {actions.repeat ? (
        <ReedButton label="Repeat this workout" onPress={actions.repeat} variant="secondary" />
      ) : null}
      <SessionNotesRow notes={notes} onPress={actions.openNotes} />
      <WorkoutPhoto sessionId={sessionId} />
      {presentation.sets > 0 ? (
        <SessionBreakdown
          errorMessage={insightState.error}
          insights={insights}
          isLoading={insightState.loading}
        />
      ) : null}
    </ScrollView>
    {editedSet ? (
      <SessionSetSheet
        key={editedSet.set?.setLogId ?? `new-${editedSet.exercise.sessionExerciseId}`}
        edited={editedSet}
        onClose={() => setEditedSet(null)}
      />
    ) : null}
    </>
  );
}

function RecapExercise({
  bestSet,
  isRecord,
  row,
  expanded,
  onEditSet,
  onToggle,
}: {
  bestSet: string | null;
  isRecord: boolean;
  row: TimelineRow;
  expanded: boolean;
  /** Null adds a set. */
  onEditSet: (set: TimelineSet | null) => void;
  onToggle: () => void;
}) {
  const { theme } = useReedTheme();
  // A last set is not necessarily the best. Keep its description neutral until insights arrive.
  const evidence = bestSet ?? row.sets.at(-1)?.summary ?? null;
  return (
    <View
    >
      <HapticPressable
        accessibilityLabel={`${expanded ? 'Hide' : 'Show'} sets for ${row.exerciseName}`}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={onToggle}
        style={({ pressed }) => [
          {
            flexDirection: 'row',
            alignItems: 'center',
            gap: theme.spacing.sm,
            minHeight: 64,
            paddingVertical: theme.spacing.xs,
          },
          getTapScaleStyle(pressed),
        ]}
      >
        <ExerciseImage imageUrl={row.imageUrl} />
        <View style={styles.cardCopy}>
          <ReedText variant="bodyStrong">{row.exerciseName}</ReedText>
          <ReedText tone="secondary" variant="caption">
            {row.setCount
              ? `${row.setCount} ${row.setCount === 1 ? 'set' : 'sets'}${evidence ? ` · ${evidence}` : ''}`
              : 'No sets logged'}
          </ReedText>
        </View>
        {isRecord ? (
          <Ionicons
            name="trophy-outline"
            size={16}
            color={String(theme.colors.accentInk)}
          />
        ) : null}
        <Ionicons
          name={expanded ? 'chevron-up' : 'chevron-down'}
          color={String(theme.colors.inkMuted)}
          size={18}
        />
      </HapticPressable>
      {expanded ? (
        <View
          style={{ paddingVertical: theme.spacing.xs }}
        >
          {row.sets.map((set) => (
            <HapticPressable
              key={set.setLogId}
              accessibilityLabel={`Edit set ${set.setNumber}, ${set.summary}`}
              accessibilityRole="button"
              onPress={() => onEditSet(set)}
              style={({ pressed }) => [
                {
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: theme.spacing.md,
                  minHeight: 44,
                },
                getTapScaleStyle(pressed),
              ]}
            >
              <ReedText tone="muted" variant="caption" style={{ width: 52 }}>
                {set.warmup ? 'Warmup' : `Set ${set.setNumber}`}
              </ReedText>
              <ReedText style={{ flex: 1, minWidth: 0 }} variant="body">
                {set.summary}
              </ReedText>
              <Ionicons name="pencil-outline" size={16} color={String(theme.colors.inkMuted)} />
            </HapticPressable>
          ))}
          <ReedButton
            label="Add a set"
            leading={<Ionicons name="add" size={18} color={String(theme.colors.inkMuted)} />}
            onPress={() => onEditSet(null)}
            style={{ alignSelf: 'flex-start' }}
            variant="quiet"
          />
        </View>
      ) : null}
    </View>
  );
}
