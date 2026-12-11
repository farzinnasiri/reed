import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { ActivityIndicator, FlatList, Pressable, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMutation, useQuery } from 'convex/react';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useFiveMinuteNow } from '@/components/home/use-five-minute-now';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import type { PulseData } from '@/components/home/pulse/use-pulse';
import type { MascotController } from '@/components/reed/mascot';
import { SessionDockMascot } from '@/components/reed/session/session-dock-mascot';
import { LiveDot } from '@/components/ui/live-dot';
import { ReedText } from '@/components/ui/reed-text';
import { HapticPressable } from '@/components/ui/haptic-pressable';
import { getTapScaleStyle, reedSprings } from '@/design/motion';
import { useReedTheme } from '@/design/provider';
import { reedSessionMetrics, reedWorkoutReviewMetrics } from '@/design/system';
import { suggestSessionDuration } from '@/domains/workout/session-duration';
import { analytics } from '@/lib/analytics';
import * as haptics from '@/design/haptics';
import * as sounds from '@/design/sounds';
import { useUserOperation } from '@/lib/use-user-operation';
import { groupByWeek } from './history-weeks';
import { historyPeriodRange, historyWeekStartDay, type HistoryPeriod } from './history-period';
import { DockFrame } from './session-dock';
import { DOCK_HEIGHT } from './session-dock.styles';
import { SessionRecap } from './session-recap';
import { useCompactElapsedLabel } from './use-compact-elapsed-label';
import { useWorkoutHistory, type EndedSummary } from './use-workout-history';
import { SessionHistoryRow } from './session-history-row';
import { SessionDeleteSheet } from './session-delete-sheet';
import { formatCompactDuration } from './session-time-format';
import { useIsUnsynced } from './unsynced-mark';
import { useWorkoutSessionRuntime } from './workout-session-runtime';
import { WorkoutSessionNotesSheet } from './workout-session-notes-sheet';
import type { WorkoutSessionStrip } from './workout-session-status-strip';
import { styles } from './workout-history-screen.styles';

const SAVED_HERE = 'Your workout is saved on this phone. It shows up here once you have signal.';
// A session open this long was almost certainly forgotten.
const STALE_SESSION_MS = 6 * 60 * 60 * 1000;

type HistoryProps = {
  selectedEndedSessionId: Id<'liveSessions'> | null;
  onOpenSession: (id: Id<'liveSessions'>) => void;
  onShowHistory: () => void;
  onResume: () => void;
  /** Finish a session that was left open: opens it with the finish sheet up. */
  onFinishOld: () => void;
  onStart: () => void;
  /** The session just finished, so its recap celebrates. */
  justFinishedId: Id<'liveSessions'> | null;
  onBack: () => void;
  contentTopInset: number;
  mascot: MascotController;
  renderSessionChrome: (props: {
    children: ReactNode;
    overlays?: ReactNode;
    dock?: ReactNode;
    strip: ComponentProps<typeof WorkoutSessionStrip>;
  }) => ReactNode;
};

export function WorkoutHistoryScreen({
  selectedEndedSessionId,
  onOpenSession,
  onShowHistory,
  onResume,
  onFinishOld,
  onStart,
  justFinishedId,
  onBack,
  contentTopInset,
  mascot,
  renderSessionChrome,
}: HistoryProps) {
  const { theme } = useReedTheme();
  const insets = useSafeAreaInsets();
  const [now] = useState(() => Date.now());
  const [entryType, setEntryType] = useState<'all' | 'workouts' | 'quick'>(
    'all',
  );
  const [weekOffset, setWeekOffset] = useState(0);
  const clockNow = useFiveMinuteNow();
  const [period, setPeriod] = useState<HistoryPeriod>('week');
  const [actionSession, setActionSession] = useState<EndedSummary | null>(null);
  const { finishing, oldestUnsyncedAt, session } = useWorkoutSessionRuntime();
  const isUnsynced = useIsUnsynced();
  const range = useMemo(() => historyPeriodRange(period, now, weekOffset), [period, now, weekOffset]);
  const selectedWeek = useMemo(() => historyPeriodRange('week', now, weekOffset), [now, weekOffset]);
  const trainingWeek = useQuery(api.home.getTrainingWeek, { weekStartDay: historyWeekStartDay(selectedWeek.since ?? now), now: clockNow });
  const list = useRef<FlatList<HistoryItem>>(null);
  const moveWeek = useCallback((direction: number) => {
    setWeekOffset(offset => Math.min(0, offset + direction));
    setPeriod('week');
  }, []);
  useEffect(() => { list.current?.scrollToOffset({ offset: 0, animated: false }); }, [weekOffset]);
  const history = useWorkoutHistory(selectedEndedSessionId, range);
  const {
    sessions,
    hasMore,
    hasMoreQuickLogs,
    isLoadingMore,
    loadMore,
    loadOlderQuickLogs,
    quickLogActivity,
    quickLogDayGroups,
    endedSessionInsights,
    endedSessionTimeline,
    expandedQuickLogDays,
  } = history;
  const [isSessionNotesOpen, setIsSessionNotesOpen] = useState(false);
  const notes = useUserOperation(
    'workout.history.notes',
    'Could not save notes. Please try again.',
  );
  const updateNotes = useMutation(api.liveSessions.updateSessionNotes);
  const repeatSession = useMutation(api.liveSessions.repeatSession);
  const removeQuickLog = useMutation(api.quickLogs.remove);
  const actions = useUserOperation('workout.history.action', 'That did not work. Please try again.');
  const setDuration = useMutation(api.liveSessions.setSessionDuration);
  const setTiming = useMutation(api.liveSessions.setSessionTiming);
  const hasActiveSession = Boolean(session);
  const activeSessionStartedAt = session?.session.startedAt ?? null;
  const isStale =
    activeSessionStartedAt !== null &&
    session?.session.manualDurationSeconds === undefined &&
    now - activeSessionStartedAt > STALE_SESSION_MS;

  const weeks = useMemo(() => {
    const cutoff = range.since ?? 0;
    const entries: HistoryEntry[] = [];
    if (entryType !== 'quick') {
      for (const item of sessions ?? []) {
        if (item.startedAt >= cutoff)
          entries.push({
            kind: 'workout',
            startedAt: item.startedAt,
            session: item,
          });
      }
    }
    if (entryType !== 'workouts') {
      // Keep older quick logs behind the unread workout pages, so pagination never jumps over them.
      const oldestLoaded =
        hasMore && entryType === 'all'
          ? (sessions?.at(-1)?.startedAt ?? Infinity)
          : 0;
      for (const group of quickLogDayGroups) {
        const logs = group.logs.filter((log) => log.loggedAt >= cutoff);
        const latestLoggedAt = Math.max(0, ...logs.map((log) => log.loggedAt));
        if (logs.length && latestLoggedAt >= oldestLoaded) {
          entries.push({
            kind: 'quick',
            startedAt: latestLoggedAt,
            group: { ...group, logs, latestLoggedAt },
          });
        }
      }
    }
    entries.sort((left, right) => right.startedAt - left.startedAt);
    return groupByWeek(entries, now).map((week) => {
      const workouts = week.items.filter((item) => item.kind === 'workout');
      const quickLogs = week.items.reduce(
        (total, item) =>
          total + (item.kind === 'quick' ? item.group.logs.length : 0),
        0,
      );
      const sets = workouts.reduce(
        (total, item) => total + item.session.presentation.sets,
        0,
      );
      const logged = workouts.filter(
        (item) => item.session.presentation.sets > 0,
      ).length;
      const unlogged = workouts.length - logged;
      const summary = [
        logged
          ? `${logged} ${logged === 1 ? 'workout' : 'workouts'} · ${sets} ${sets === 1 ? 'set' : 'sets'}`
          : null,
        quickLogs
          ? `${quickLogs} ${quickLogs === 1 ? 'quick log' : 'quick logs'}`
          : null,
        unlogged ? `${unlogged} without logs` : null,
      ]
        .filter(Boolean)
        .join(' · ');
      return { ...week, summary };
    });
  }, [now, sessions, quickLogDayGroups, hasMore, entryType, range.since]);
  const loadingHistory =
    (entryType !== 'quick' && sessions === undefined) ||
    (entryType !== 'workouts' && quickLogActivity === undefined);
  const canLoadOlderWorkouts = hasMore && entryType !== 'quick';
  const canLoadOlderQuickLogs = hasMoreQuickLogs && entryType !== 'workouts';
  const canLoadMore = canLoadOlderWorkouts || canLoadOlderQuickLogs;
  const loadOlder = () => {
    if (canLoadOlderWorkouts) loadMore();
    if (canLoadOlderQuickLogs) loadOlderQuickLogs();
  };
  const olderLabel = canLoadOlderWorkouts
    ? canLoadOlderQuickLogs
      ? 'training'
      : 'workouts'
    : 'quick logs';
  const items = useMemo<HistoryItem[]>(
    () =>
      weeks.flatMap((week) => [
        {
          kind: 'heading' as const,
          key: `week-${week.key}`,
          label: week.label,
          summary: week.summary,
        },
        ...week.items.map((item) => ({
          ...item,
          key:
            item.kind === 'workout'
              ? item.session.sessionId
              : `quick-${item.group.dayKey}`,
        })),
      ]),
    [weeks],
  );
  const resetScroll = () =>
    list.current?.scrollToOffset({ offset: 0, animated: false });
  const changeType = (value: typeof entryType) => {
    setEntryType(value);
    resetScroll();
  };
  const changePeriod = (value: HistoryPeriod) => {
    setPeriod(value);
    if (value === 'week') setWeekOffset(0);
    resetScroll();
  };
  const openDelete = useCallback(
    (item: EndedSummary) => setActionSession(item),
    [],
  );
  const renderItem = ({ item }: { item: HistoryItem }) =>
    item.kind === 'heading' ? (
      <View
        style={{
          paddingTop: theme.spacing.lg,
          paddingBottom: theme.spacing.sm,
          gap: theme.spacing.xxs,
        }}
      >
        <ReedText variant="bodyStrong">{item.label}</ReedText>
        <ReedText tone="muted" variant="caption">
          {item.summary}
        </ReedText>
      </View>
    ) : item.kind === 'workout' ? (
      <SessionHistoryRow
        session={item.session}
        onOpen={onOpenSession}
        onDelete={openDelete}
      />
    ) : (
      <QuickLogHistoryRow
        group={item.group}
        expanded={expandedQuickLogDays.includes(item.group.dayKey)}
        onToggle={() => history.toggleQuickLogDay(item.group.dayKey)}
        onDelete={(logId) =>
          void actions.run(async () => {
            await removeQuickLog({ logId });
            history.forgetDeletedQuickLog(logId);
            haptics.saved();
          })
        }
      />
    );

  async function handleSaveSessionNotes(
    sessionId: Id<'liveSessions'>,
    value: string,
  ) {
    const result = await notes.run(async () => {
      await updateNotes({ sessionId, notes: value });
      setIsSessionNotesOpen(false);
    });
    return result.status === 'success';
  }

  if (selectedEndedSessionId) {
    const ended = endedSessionTimeline;
    const endedAt = ended?.endedAt ?? 0;
    const durationLabel = ended
      ? formatCompactDuration(
          ended.manualDurationSeconds ?? (endedAt - ended.startedAt) / 1000,
        )
      : '0s';
    const lastSetAt = ended
      ? Math.max(
          0,
          ...ended.timeline.flatMap((row) =>
            row.sets.map((setEntry) => setEntry.loggedAt),
          ),
        ) || null
      : null;
    const suggestedSeconds = ended
      ? suggestSessionDuration(
          {
            startedAt: ended.startedAt,
            endedAt: ended.endedAt,
            manualDurationSeconds: ended.manualDurationSeconds,
            lastSetAt,
          },
          now,
        )
      : null;

    return renderSessionChrome({
      strip: {
        lead: <ReedText variant="bodyStrong">Sessions</ReedText>,
        onBack: () => {
          setIsSessionNotesOpen(false);
          onShowHistory();
        },
        sets: '',
      },
      children:
        // A workout finished a moment ago may still be on its way to the backend.
        ended === undefined || (ended === null && oldestUnsyncedAt !== null) ? (
          <View style={[styles.loadingInline, { paddingHorizontal: theme.spacing.gutter, paddingTop: contentTopInset }]}>
            {finishing && isUnsynced ? null : <ActivityIndicator color={String(theme.colors.accent)} />}
            <ReedText style={styles.loadingCopy} tone="muted" variant="caption">
              {!finishing ? 'Loading session.' : isUnsynced ? SAVED_HERE : 'Saving your workout.'}
            </ReedText>
          </View>
        ) : ended === null ? (
          <View style={[styles.trainingShelf, { paddingHorizontal: theme.spacing.gutter, paddingTop: contentTopInset }]}>
            <ReedText variant="bodyStrong">Session unavailable.</ReedText>
          </View>
        ) : (
          <SessionRecap
            sessionId={selectedEndedSessionId}
            contentTopInset={contentTopInset}
            data={{
              presentation: ended.presentation,
              dateLabel: formatLongDate(ended.startedAt),
              durationFallback: durationLabel,
              notes: ended.userNotes ?? '',
              minutes: Math.max(
                0,
                Math.round(
                  (ended.manualDurationSeconds ??
                    (endedAt - ended.startedAt) / 1000) / 60,
                ),
              ),
              lastSetAt,
              suggestedSeconds,
              timeline: ended.timeline,
              timing: {
                startedAt: ended.startedAt,
                endedAt: ended.endedAt,
                manualDurationSeconds: ended.manualDurationSeconds,
              },
            }}
            insightState={{
              value: endedSessionInsights ?? null,
              error:
                endedSessionInsights === null
                  ? 'Insights are not available for this session.'
                  : null,
              loading: endedSessionInsights === undefined,
            }}
            mascotController={mascot}
            celebrate={justFinishedId === selectedEndedSessionId}
            actions={{
              repeat: hasActiveSession
                ? null
                : () =>
                    void actions.run(async () => {
                      await repeatSession({ sessionId: selectedEndedSessionId });
                      analytics.workoutSessionStarted();
                      sounds.workoutStarted();
                      onResume();
                    }),
              openNotes: () => setIsSessionNotesOpen(true),
              saveTiming: {
                date: startedAt => setTiming({ sessionId: selectedEndedSessionId, startedAt }),
                duration: durationSeconds => setDuration({ sessionId: selectedEndedSessionId, durationSeconds }),
              },
              isApplyingDuration: notes.isWorking,
              applyDuration: (seconds) =>
                void notes.run(() =>
                  setDuration({
                    sessionId: selectedEndedSessionId,
                    durationSeconds: seconds,
                  }),
                ),
            }}
            seed={hashString(selectedEndedSessionId)}
          />
        ),
      overlays: ended ? (
        <WorkoutSessionNotesSheet
          sessionId={selectedEndedSessionId}
          initialNotes={ended.userNotes ?? ''}
          isOpen={isSessionNotesOpen}
          isSaving={notes.isWorking}
          onClose={() => setIsSessionNotesOpen(false)}
          onSave={(value) =>
            handleSaveSessionNotes(selectedEndedSessionId, value)
          }
        />
      ) : null,
    });
  }

  return renderSessionChrome({
    strip: {
      lead: <ReedText variant="bodyStrong">Sessions</ReedText>,
      onBack,
      sets: '',
    },
    children: (
      <FlatList
        ref={list}
        data={loadingHistory ? [] : items}
        keyExtractor={(item) => item.key}
        renderItem={renderItem}
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={5}
        extraData={expandedQuickLogDays}
        contentContainerStyle={{
          paddingHorizontal: theme.spacing.gutter,
          paddingTop: contentTopInset,
          paddingBottom: insets.bottom + DOCK_HEIGHT + reedSessionMetrics.dock,
        }}
        showsVerticalScrollIndicator={false}
        onEndReached={() => {
          if (canLoadMore && !isLoadingMore) loadOlder();
        }}
        onEndReachedThreshold={0.7}
        ListHeaderComponent={
          <View style={{ gap: theme.spacing.lg, paddingBottom: theme.spacing.xs }}>
            <WeekCard
              week={trainingWeek}
              offset={weekOffset}
              since={selectedWeek.since ?? now}
              onMove={moveWeek}
            />
            <View style={{ gap: theme.spacing.sm }}>
              <HistoryFilter
                value={entryType}
                onChange={changeType}
                options={[
                  { value: 'all', label: 'All', accessibilityLabel: 'Show all training' },
                  { value: 'workouts', label: 'Workouts', accessibilityLabel: 'Show workouts' },
                  { value: 'quick', label: 'Quick logs', accessibilityLabel: 'Show quick logs' },
                ]}
              />
              <PeriodFilter
                value={period}
                onChange={changePeriod}
                options={[
                  {
                    value: 'week',
                    label: weekOffset === 0 ? 'This week' : 'Selected week',
                    accessibilityLabel: `Filter history: ${weekOffset === 0 ? 'This week' : 'Selected week'}`,
                  },
                  { value: 'month', label: '30 days', accessibilityLabel: `Filter history: Last 30 days, ${historyPeriodRange('month', now).label}` },
                  { value: 'all', label: 'Any time', accessibilityLabel: 'Filter history: Any time' },
                ]}
              />
            </View>
            {finishing && isUnsynced ? (
              <ReedText tone="muted" variant="caption">
                {SAVED_HERE}
              </ReedText>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          <View style={{ paddingVertical: theme.spacing.xl }}>
            {loadingHistory ? (
              <View style={styles.loadingInline}>
                <ActivityIndicator color={String(theme.colors.accent)} />
                <ReedText tone="muted" variant="caption">
                  Loading training history.
                </ReedText>
              </View>
            ) : !canLoadMore ? (
              <ReedText tone="muted" variant="caption">
                {entryType === 'all' && period === 'all'
                  ? 'Your workouts and quick logs will appear here.'
                  : entryType === 'all' && period === 'week'
                    ? `Nothing logged ${weekOffset === 0 ? 'this week yet' : 'that week'}.`
                    : 'No training matches these filters.'}
              </ReedText>
            ) : null}
          </View>
        }
        ListFooterComponent={
          <View>
            {canLoadMore ? (
              <HapticPressable
                accessibilityRole="button"
                accessibilityLabel={`Load older ${olderLabel}`}
                disabled={isLoadingMore}
                onPress={loadOlder}
                style={styles.loadingInline}
              >
                {isLoadingMore ? (
                  <ActivityIndicator color={String(theme.colors.accent)} />
                ) : null}
                <ReedText tone="accent" variant="caption">
                  {isLoadingMore
                    ? `Loading older ${olderLabel}.`
                    : `Load older ${olderLabel}`}
                </ReedText>
              </HapticPressable>
            ) : null}
            {notes.errorMessage ?? actions.errorMessage ? (
              <ReedText style={styles.inlineError} tone="danger">
                {notes.errorMessage ?? actions.errorMessage}
              </ReedText>
            ) : null}
          </View>
        }
      />
    ),
    overlays: actionSession ? (
      <SessionDeleteSheet
        key={actionSession.sessionId}
        session={actionSession}
        onClose={() => setActionSession(null)}
        onDeleted={() => history.forgetDeletedSession(actionSession.sessionId)}
      />
    ) : null,
    dock: (
      <DockFrame>
        <SessionDockMascot
          hidden={false}
          label="Back to Reed"
          mascot={mascot}
          onTalk={onBack}
        />
        <Pressable
          accessibilityLabel={
            isStale
              ? 'Finish the old workout session'
              : hasActiveSession
                ? 'Resume active workout session'
                : 'Start a live workout session'
          }
          accessibilityRole="button"
          onPress={
            isStale ? onFinishOld : hasActiveSession ? onResume : onStart
          }
          style={({ pressed }) => [
            styles.startButton,
            { backgroundColor: theme.colors.accent },
            getTapScaleStyle(pressed),
          ]}
        >
          {hasActiveSession && activeSessionStartedAt ? (
            <>
              <LiveDot color={String(theme.colors.accentText)} />
              <ReedText
                numberOfLines={1}
                style={[
                  styles.startButtonCopy,
                  { color: theme.colors.accentText },
                ]}
                variant="bodyStrong"
              >
                {isStale ? 'Finish old session' : 'Resume session'}
              </ReedText>
              <OngoingElapsed
                startedAt={activeSessionStartedAt}
                manualDurationSeconds={session?.session.manualDurationSeconds}
              />
            </>
          ) : (
            <>
              <Ionicons
                color={String(theme.colors.accentText)}
                name="barbell-outline"
                size={20}
              />
              <ReedText
                style={{ color: theme.colors.accentText }}
                variant="bodyStrong"
              >
                Start session
              </ReedText>
            </>
          )}
        </Pressable>
      </DockFrame>
    ),
  });
}

type HistoryEntry =
  | { kind: 'workout'; startedAt: number; session: EndedSummary }
  | {
      kind: 'quick';
      startedAt: number;
      group: ReturnType<typeof useWorkoutHistory>['quickLogDayGroups'][number];
    };
type HistoryItem =
  | (HistoryEntry & { key: string })
  | { kind: 'heading'; key: string; label: string; summary: string };

type FilterOption<T extends string> = { value: T; label: string; accessibilityLabel: string };

/**
 * Entry type, as one segmented track. Selection changes synchronously; it does not wait for an
 * animated indicator.
 */
function HistoryFilter<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (value: T) => void;
  options: FilterOption<T>[];
}) {
  const { theme } = useReedTheme();
  return (
    <View
      accessibilityRole="tablist"
      style={{
        flexDirection: 'row',
        padding: theme.spacing.xxs,
        borderRadius: theme.radii.pill,
        backgroundColor: theme.colors.surface,
      }}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <HapticPressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityLabel={option.accessibilityLabel}
            accessibilityState={{ selected }}
            feedback={!selected}
            onPress={() => {
              if (!selected) onChange(option.value);
            }}
            style={{
              flex: 1,
              minHeight: 40,
              justifyContent: 'center',
              alignItems: 'center',
              borderRadius: theme.radii.pill,
              backgroundColor: selected ? theme.colors.surfaceHigh : 'transparent',
            }}
          >
            <ReedText
              variant="caption"
              tone={selected ? 'default' : 'muted'}
              style={selected ? { fontWeight: '600' } : undefined}
            >
              {option.label}
            </ReedText>
          </HapticPressable>
        );
      })}
    </View>
  );
}

/** Time range, quieter than the entry type: left-aligned text choices under it. */
function PeriodFilter<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (value: T) => void;
  options: FilterOption<T>[];
}) {
  const { theme } = useReedTheme();
  return (
    <View style={{ flexDirection: 'row', gap: theme.spacing.xxs }}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <HapticPressable
            key={option.value}
            accessibilityRole="button"
            accessibilityLabel={option.accessibilityLabel}
            accessibilityState={{ selected }}
            feedback={!selected}
            onPress={() => {
              if (!selected) onChange(option.value);
            }}
            style={{
              minHeight: 36,
              justifyContent: 'center',
              paddingHorizontal: theme.spacing.sm,
              borderRadius: theme.radii.pill,
              backgroundColor: selected ? theme.colors.accentSoft : 'transparent',
            }}
          >
            <ReedText variant="caption" tone={selected ? 'accent' : 'muted'}>
              {option.label}
            </ReedText>
          </HapticPressable>
        );
      })}
    </View>
  );
}

const WEEK_SWIPE_COMMIT = 56;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/**
 * The selected week's training days. Swipe right for the previous week, left for the next; the
 * card follows the finger, resists where there is no next week, and settles back.
 */
function WeekCard({
  week,
  offset,
  since,
  onMove,
}: {
  week: PulseData['week'] | undefined;
  offset: number;
  since: number;
  onMove: (direction: number) => void;
}) {
  const { theme } = useReedTheme();
  const drag = useSharedValue(0);
  const canGoNext = offset < 0;
  const swipe = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetX([-16, 16])
        .failOffsetY([-12, 12])
        .onUpdate((event) => {
          const blocked = event.translationX < 0 && !canGoNext;
          drag.set(event.translationX * (blocked ? 0.15 : 0.5));
        })
        .onEnd((event) => {
          const direction = event.translationX > 0 ? -1 : 1;
          if (Math.abs(event.translationX) > WEEK_SWIPE_COMMIT && (direction < 0 || canGoNext)) {
            scheduleOnRN(onMove, direction);
          }
          drag.set(withSpring(0, reedSprings.snappy));
        }),
    [canGoNext, drag, onMove],
  );
  const dragStyle = useAnimatedStyle(() => ({ transform: [{ translateX: drag.get() }] }));
  const title = offset === 0 ? 'This week' : offset === -1 ? 'Last week' : formatWeekRange(since);
  const count = week
    ? week.target !== null
      ? `${week.count} of ${week.target} days`
      : `${week.count} ${week.count === 1 ? 'day' : 'days'}`
    : null;
  const subtitle = [offset > -2 ? formatWeekRange(since) : null, count].filter(Boolean).join(' · ');
  return (
    <GestureDetector gesture={swipe}>
      <View
        collapsable={false}
        accessibilityHint="Swipe right for the previous week, left for the next."
        style={{
          backgroundColor: theme.colors.surface,
          borderRadius: theme.radii.card,
          paddingHorizontal: theme.spacing.gutter,
          paddingTop: theme.spacing.sm,
          paddingBottom: theme.spacing.gutter,
          gap: theme.spacing.md,
          overflow: 'hidden',
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.xs }}>
          <View style={{ flex: 1, gap: 2, minWidth: 0 }}>
            <ReedText variant="bodyStrong" numberOfLines={1}>{title}</ReedText>
            <ReedText variant="caption" tone="muted" numberOfLines={1}>
              {subtitle}
            </ReedText>
          </View>
          <WeekArrow direction={-1} onMove={onMove} />
          <WeekArrow direction={1} disabled={!canGoNext} onMove={onMove} />
        </View>
        <Animated.View
          style={[{ flexDirection: 'row', minHeight: 52 }, dragStyle]}
          accessibilityLabel={week ? `${count} trained ${offset === 0 ? 'this week' : 'in the selected week'}` : 'Loading training days'}
        >
          {week ? (
            week.days.map((day, index) => (
              // Days still ahead are dimmed, so an empty past day reads as skipped, not as not-yet.
              <View key={index} style={{ flex: 1, alignItems: 'center', gap: theme.spacing.xs, opacity: isFutureDay(since, index) ? 0.35 : 1 }}>
                <View
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: theme.radii.pill,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: day === 'done' ? theme.colors.accent : theme.colors.surfaceHigh,
                    borderWidth: day === 'today' ? 1.5 : 0,
                    borderColor: theme.colors.accent,
                  }}
                >
                  {day === 'done' ? (
                    <Ionicons name="checkmark" size={15} color={String(theme.colors.accentText)} />
                  ) : null}
                </View>
                <ReedText variant="micro" tone={day === 'today' ? 'accent' : 'muted'}>
                  {WEEKDAYS[index]}
                </ReedText>
              </View>
            ))
          ) : (
            <View style={{ flex: 1, justifyContent: 'center' }}>
              <ActivityIndicator color={String(theme.colors.accent)} />
            </View>
          )}
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

function WeekArrow({
  direction,
  disabled = false,
  onMove,
}: {
  direction: -1 | 1;
  disabled?: boolean;
  onMove: (direction: number) => void;
}) {
  const { theme } = useReedTheme();
  return (
    <HapticPressable
      accessibilityRole="button"
      accessibilityLabel={direction < 0 ? 'Previous week' : 'Next week'}
      disabled={disabled}
      onPress={() => onMove(direction)}
      style={({ pressed }) => [
        {
          width: 40,
          height: 40,
          borderRadius: theme.radii.pill,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: theme.colors.surfaceRaised,
          opacity: disabled ? 0.35 : 1,
        },
        getTapScaleStyle(pressed, disabled),
      ]}
    >
      <Ionicons
        name={direction < 0 ? 'chevron-back' : 'chevron-forward'}
        size={18}
        color={String(theme.colors.ink)}
      />
    </HapticPressable>
  );
}

function isFutureDay(weekStart: number, index: number) {
  const day = new Date(weekStart);
  day.setDate(day.getDate() + index);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return day.getTime() > today.getTime();
}

/** "Nov 2 – 8", or "Oct 26 – Nov 1" across a month. */
function formatWeekRange(since: number) {
  const last = new Date(since);
  last.setDate(last.getDate() + 6);
  const start = new Date(since);
  const month = new Intl.DateTimeFormat('en', { month: 'short' });
  return start.getMonth() === last.getMonth()
    ? `${month.format(start)} ${start.getDate()} – ${last.getDate()}`
    : `${month.format(start)} ${start.getDate()} – ${month.format(last)} ${last.getDate()}`;
}

function QuickLogHistoryRow({
  group,
  expanded,
  onDelete,
  onToggle,
}: {
  group: ReturnType<typeof useWorkoutHistory>['quickLogDayGroups'][number];
  expanded: boolean;
  onDelete: (logId: Id<'activityLogs'>) => void;
  onToggle: () => void;
}) {
  const { theme } = useReedTheme();
  const [confirming, setConfirming] = useState<Id<'activityLogs'> | null>(null);
  const names = [...new Set(group.logs.map((log) => log.exerciseName))];
  const title =
    names.slice(0, 2).join(' · ') +
    (names.length > 2 ? ` +${names.length - 2}` : '');
  return (
    <View>
      <HapticPressable
        accessibilityRole="button"
        accessibilityLabel={`${expanded ? 'Collapse' : 'Expand'} quick logs from ${formatSessionDate(group.latestLoggedAt)}`}
        accessibilityState={{ expanded }}
        onPress={onToggle}
        style={({ pressed, hovered }) => [
          {
            flexDirection: 'row',
            alignItems: 'center',
            gap: theme.spacing.sm,
            paddingVertical: theme.spacing.md,
            paddingHorizontal: theme.spacing.xs,
            borderRadius: theme.radii.md,
            backgroundColor:
              pressed || hovered
                ? theme.colors.surfaceRaised
                : theme.colors.canvas,
          },
        ]}
      >
        <View
          style={{
            width: reedWorkoutReviewMetrics.artwork,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons
            name="flash-outline"
            size={24}
            color={String(theme.colors.inkSecondary)}
          />
        </View>
        <View style={{ flex: 1, gap: theme.spacing.xxs, minWidth: 0 }}>
          <ReedText variant="bodyStrong" numberOfLines={2}>
            {title}
          </ReedText>
          <ReedText tone="secondary" variant="caption">
            {formatSessionDate(group.latestLoggedAt)}
          </ReedText>
          <ReedText tone="muted" variant="caption">
            {group.logs.length}{' '}
            {group.logs.length === 1 ? 'quick log' : 'quick logs'}
          </ReedText>
        </View>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: theme.spacing.xxs,
          }}
        >
          <ReedText tone="accent" variant="micro">
            {expanded ? 'Hide' : 'View'}
          </ReedText>
          <Ionicons
            name={expanded ? 'chevron-up' : 'chevron-down'}
            size={16}
            color={String(theme.colors.accentInk)}
          />
        </View>
      </HapticPressable>
      {expanded ? (
        <View
          style={{
            gap: theme.spacing.sm,
            paddingBottom: theme.spacing.md,
            paddingLeft: reedWorkoutReviewMetrics.artwork + theme.spacing.lg,
            paddingTop: theme.spacing.sm,
          }}
        >
          {group.logs.map((log) => (
            <View key={log._id} style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm }}>
              <View style={{ flex: 1, gap: theme.spacing.xxs, minWidth: 0 }}>
              <ReedText variant="caption">{log.exerciseName}</ReedText>
              <ReedText tone="muted" variant="caption">
                {log.summary}
              </ReedText>
              <ReedText tone="muted" variant="micro">
                {new Intl.DateTimeFormat('en', {
                  hour: 'numeric',
                  minute: '2-digit',
                }).format(log.loggedAt)}
              </ReedText>
              </View>
              <HapticPressable
                accessibilityLabel={`${confirming === log._id ? 'Confirm delete' : 'Delete'} ${log.exerciseName}, ${log.summary}`}
                accessibilityRole="button"
                onPress={() => {
                  if (confirming === log._id) onDelete(log._id);
                  else setConfirming(log._id);
                }}
                style={{ minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' }}
              >
                <Ionicons
                  name={confirming === log._id ? 'checkmark' : 'trash-outline'}
                  size={18}
                  color={String(confirming === log._id ? theme.colors.dangerInk : theme.colors.inkMuted)}
                />
              </HapticPressable>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function OngoingElapsed({
  startedAt,
  manualDurationSeconds,
}: {
  startedAt: number;
  manualDurationSeconds?: number;
}) {
  const { theme } = useReedTheme();
  const label =
    useCompactElapsedLabel(startedAt, manualDurationSeconds) ?? '0s';
  return (
    <ReedText
      // A fixed minimum slot: Android ignores Figtree's tabular figures, and the label beside it would shift.
      style={{ color: theme.colors.accentText, flexShrink: 0, fontVariant: ['tabular-nums'], minWidth: 32, textAlign: 'right' }}
      variant="bodyStrong"
    >
      {label}
    </ReedText>
  );
}

function formatSessionDate(timestamp: number) {
  return new Intl.DateTimeFormat('en', {
    day: 'numeric',
    month: 'short',
    weekday: 'short',
  }).format(new Date(timestamp));
}

function formatLongDate(timestamp: number) {
  return new Intl.DateTimeFormat('en', {
    day: 'numeric',
    month: 'short',
    weekday: 'long',
  }).format(new Date(timestamp));
}

function hashString(value: string) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1)
    hash = (Math.imul(hash, 31) + value.charCodeAt(index)) | 0;
  return hash >>> 0;
}
