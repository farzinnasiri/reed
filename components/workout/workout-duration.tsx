import * as haptics from '@/design/haptics';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { useMutation } from 'convex/react';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import {
  MAX_WORKOUT_DURATION_SECONDS,
  sessionDurationSeconds,
} from '@/domains/workout/session-duration';
import { ReedSheet } from '@/components/ui/reed-sheet';
import { ReedButton } from '@/components/ui/reed-button';
import { ReedSheetTextInput } from '@/components/ui/reed-sheet-input';
import { DurationWheel } from './duration-wheel';
import { SessionDatePicker } from './session-date-picker';
import { reedWorkoutReviewMetrics } from '@/design/system';
import { ReedText } from '@/components/ui/reed-text';
import { useReedTheme } from '@/design/provider';
import { getTapScaleStyle } from '@/design/motion';
import { useUserOperation } from '@/lib/use-user-operation';
import { formatCompactDuration } from './session-time-format';
import { useCompactElapsedLabel } from './use-compact-elapsed-label';

export type WorkoutTiming = {
  sessionId: Id<'liveSessions'>;
  startedAt: number;
  recordedStartedAt?: number;
  endedAt?: number;
  manualDurationSeconds?: number;
};
export type TimingPart = 'date' | 'duration';
export type TimingEdit = { part: TimingPart; openedAt: number };

/** Date and duration are separate facts with separate edits: when you trained, and for how long. */
export function WorkoutTimingRows({
  timing,
  fallback,
}: {
  timing: WorkoutTiming;
  fallback: string;
}) {
  const [editing, setEditing] = useState<TimingEdit | null>(null);
  const live = useCompactElapsedLabel(
    timing.endedAt === undefined && timing.manualDurationSeconds === undefined
      ? timing.startedAt
      : undefined,
  );
  const duration =
    timing.manualDurationSeconds !== undefined
      ? formatCompactDuration(timing.manualDurationSeconds)
      : timing.endedAt !== undefined
        ? formatCompactDuration(sessionDurationSeconds(timing, timing.endedAt))
        : (live ?? fallback);
  const start = timing.recordedStartedAt ?? timing.startedAt;
  return (
    <View>
      <TimingRow
        label="Date"
        value={formatStart(start)}
        accessibilityLabel={`Edit workout date and start time, ${formatStart(start)}`}
        onPress={() => setEditing({ part: 'date', openedAt: Date.now() })}
      />
      <TimingRow
        label={timing.manualDurationSeconds !== undefined ? 'Duration · adjusted' : 'Duration'}
        value={duration}
        accessibilityLabel={`Edit workout duration, ${duration}`}
        onPress={() => setEditing({ part: 'duration', openedAt: Date.now() })}
      />
      <WorkoutTimingEditor timing={timing} editing={editing} onClose={() => setEditing(null)} />
    </View>
  );
}

function TimingRow({
  label,
  value,
  accessibilityLabel,
  onPress,
}: {
  label: string;
  value: string;
  accessibilityLabel: string;
  onPress: () => void;
}) {
  const { theme } = useReedTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={({ pressed }) => [
        {
          minHeight: 56,
          flexDirection: 'row',
          alignItems: 'center',
          gap: theme.spacing.md,
          paddingVertical: theme.spacing.xs,
        },
        getTapScaleStyle(pressed),
      ]}
    >
      <ReedText tone="secondary" variant="caption" style={{ width: 96 }}>
        {label}
      </ReedText>
      <ReedText variant="bodyStrong" style={{ flex: 1 }} numberOfLines={1}>
        {value}
      </ReedText>
      <ReedText tone="accent" variant="caption">
        Edit
      </ReedText>
    </Pressable>
  );
}

function formatStart(timestamp: number) {
  return new Intl.DateTimeFormat('en', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(timestamp);
}

/** One sheet per part, so each opens at the size its own content needs. */
export function WorkoutTimingEditor({
  timing,
  editing,
  onClose,
}: {
  timing: WorkoutTiming;
  editing: TimingEdit | null;
  onClose: () => void;
}) {
  return (
    <>
      <WorkoutDateEditor
        timing={timing}
        openedAt={editing?.part === 'date' ? editing.openedAt : null}
        onClose={onClose}
      />
      <WorkoutDurationEditor
        timing={timing}
        openedAt={editing?.part === 'duration' ? editing.openedAt : null}
        onClose={onClose}
      />
    </>
  );
}

function WorkoutDateEditor({
  timing,
  openedAt,
  onClose,
}: {
  timing: WorkoutTiming;
  openedAt: number | null;
  onClose: () => void;
}) {
  const { theme } = useReedTheme();
  const save = useMutation(api.liveSessions.setSessionTiming);
  const operation = useUserOperation(
    'workout.date',
    'Could not save the workout date. Try again.',
  );
  const [startedAt, setStartedAt] = useState(timing.recordedStartedAt ?? timing.startedAt);
  const [previousOpening, setPreviousOpening] = useState<number | null>(null);
  if (openedAt !== previousOpening) {
    setPreviousOpening(openedAt);
    if (openedAt !== null) {
      setStartedAt(timing.recordedStartedAt ?? timing.startedAt);
      operation.clearError();
    }
  }
  const inFuture = startedAt > (openedAt ?? 0);
  async function commit() {
    const result = await operation.run(() =>
      save({ sessionId: timing.sessionId, startedAt }),
    );
    if (result.status === 'success') {
      haptics.saved();
      onClose();
    } else if (result.status === 'error') haptics.warning();
  }
  return (
    <ReedSheet open={openedAt !== null} onDismiss={onClose} scrollable>
      <View style={{ gap: theme.spacing.lg, paddingTop: theme.spacing.xs }}>
        <View style={{ gap: theme.spacing.xxs }}>
          <ReedText variant="title">Date and time</ReedText>
          <ReedText tone="secondary" variant="caption">
            When this workout started. Sets keep their place in it.
          </ReedText>
        </View>
        <SessionDatePicker value={startedAt} maximum={openedAt ?? timing.startedAt} onChange={setStartedAt} />
        {inFuture ? <ReedText tone="danger" variant="caption">Choose a date and time in the past.</ReedText> : null}
        {operation.errorMessage ? (
          <ReedText tone="danger" variant="caption">{operation.errorMessage}</ReedText>
        ) : null}
        <View style={{ gap: theme.spacing.xs }}>
          <ReedButton
            hapticTap
            label={operation.isWorking ? 'Saving…' : 'Save date'}
            disabled={inFuture || operation.isWorking}
            onPress={() => void commit()}
          />
          <ReedButton label="Cancel" variant="quiet" disabled={operation.isWorking} onPress={onClose} />
        </View>
      </View>
    </ReedSheet>
  );
}

function WorkoutDurationEditor({
  timing,
  openedAt,
  onClose,
}: {
  timing: WorkoutTiming;
  openedAt: number | null;
  onClose: () => void;
}) {
  const { theme } = useReedTheme();
  const save = useMutation(api.liveSessions.setSessionDuration);
  const operation = useUserOperation(
    'workout.duration',
    'Could not save workout duration. Try again.',
  );
  const [hours, setHours] = useState('0');
  const [minutes, setMinutes] = useState('0');
  const [seconds, setSeconds] = useState('0');
  const [typing, setTyping] = useState(false);
  const [recorded, setRecorded] = useState(0);
  const duration =
    Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
  const valid =
    /^\d+$/.test(hours) &&
    /^\d+$/.test(minutes) &&
    /^\d+$/.test(seconds) &&
    Number(minutes) < 60 &&
    Number(seconds) < 60 &&
    duration > 0 &&
    duration <= MAX_WORKOUT_DURATION_SECONDS;
  const [previousOpening, setPreviousOpening] = useState<number | null>(null);
  if (openedAt !== previousOpening) {
    setPreviousOpening(openedAt);
    if (openedAt !== null) {
      const value = Math.min(
        MAX_WORKOUT_DURATION_SECONDS,
        sessionDurationSeconds(timing, openedAt),
      );
      setHours(String(Math.floor(value / 3600)));
      setMinutes(String(Math.floor(value / 60) % 60));
      setSeconds(String(value % 60));
      setRecorded(
        sessionDurationSeconds(
          { ...timing, manualDurationSeconds: undefined },
          openedAt,
        ),
      );
      setTyping(false);
      operation.clearError();
    }
  }
  async function commit(value: number | null) {
    const result = await operation.run(() =>
      save({ sessionId: timing.sessionId, durationSeconds: value }),
    );
    if (result.status === 'success') {
      haptics.saved();
      onClose();
    } else if (result.status === 'error') haptics.warning();
  }
  return (
    <ReedSheet open={openedAt !== null} onDismiss={onClose}>
      <View style={{ paddingTop: theme.spacing.xs, gap: theme.spacing.lg }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <ReedText variant="title">Duration</ReedText>
          <ReedButton
            label="Cancel"
            variant="quiet"
            onPress={() => onClose()}
          />
        </View>
        <ReedText tone="secondary" variant="body">
          How long did you train?
        </ReedText>
        {typing ? (
          <View
            style={{
              flexDirection: 'row',
              gap: theme.spacing.sm,
              minHeight:
                reedWorkoutReviewMetrics.wheelRow *
                (reedWorkoutReviewMetrics.wheelRows + 1),
              alignItems: 'center',
            }}
          >
            {[
              { label: 'Hours', value: hours, change: setHours },
              { label: 'Minutes', value: minutes, change: setMinutes },
              { label: 'Seconds', value: seconds, change: setSeconds },
            ].map((field) => (
              <View
                key={field.label}
                style={{ flex: 1, gap: theme.spacing.xs }}
              >
                <ReedText variant="caption" tone="muted">
                  {field.label}
                </ReedText>
                <ReedSheetTextInput
                  accessibilityLabel={field.label}
                  keyboardType="number-pad"
                  value={field.value}
                  onChangeText={field.change}
                  style={{
                    ...theme.typography.stat,
                    color: theme.colors.ink,
                    backgroundColor: theme.colors.surfaceRaised,
                    borderRadius: theme.radii.sm,
                    padding: theme.spacing.sm,
                    minHeight: 52,
                  }}
                />
              </View>
            ))}
          </View>
        ) : (
          <View style={{ flexDirection: 'row', gap: theme.spacing.sm }}>
            <DurationWheel
              label="Hours"
              value={Number(hours)}
              max={24}
              onChange={(value) => {
                setHours(String(value));
                if (value === 24) {
                  setMinutes('0');
                  setSeconds('0');
                }
              }}
            />
            <DurationWheel
              label="Minutes"
              value={Number(minutes)}
              max={Number(hours) === 24 ? 0 : 59}
              onChange={(value) => setMinutes(String(value))}
            />
            <DurationWheel
              label="Seconds"
              value={Number(seconds)}
              max={Number(hours) === 24 ? 0 : 59}
              onChange={(value) => setSeconds(String(value))}
            />
          </View>
        )}
        <ReedButton
          label={typing ? 'Use picker' : 'Enter a time'}
          variant="quiet"
          onPress={() => {
            if (typing) {
              const safe = Math.min(
                MAX_WORKOUT_DURATION_SECONDS,
                Math.max(0, Number.isFinite(duration) ? duration : 0),
              );
              setHours(String(Math.floor(safe / 3600)));
              setMinutes(String(Math.floor(safe / 60) % 60));
              setSeconds(String(safe % 60));
            }
            setTyping((value) => !value);
          }}
        />
        <ReedButton
          hapticTap
          label={operation.isWorking ? 'Saving…' : 'Save duration'}
          disabled={!valid || operation.isWorking}
          onPress={() => void commit(duration)}
        />
        <ReedButton
          hapticTap
          label={`Reset to recorded · ${formatCompactDuration(recorded)}`}
          variant="quiet"
          disabled={operation.isWorking}
          onPress={() => void commit(null)}
        />
        {!valid ? (
          <ReedText tone="muted" variant="caption">
            Choose a time between 1 second and 24 hours.
          </ReedText>
        ) : null}
        {operation.errorMessage ? (
          <ReedText tone="danger">{operation.errorMessage}</ReedText>
        ) : null}
      </View>
    </ReedSheet>
  );
}
