import { endWorkoutActivity } from '@/lib/live-activity/sync';
import { WorkoutTimingEditor, type SaveTiming, type TimingEdit } from './workout-duration';
import { normalizeMetricValueForField } from '@/domains/workout/metric-formatting';
import { setsOf } from '@/domains/workout/live-workout';
import { summarizeMetrics } from '@/domains/workout/recipes';
import { loggedWorkSeconds } from '@/domains/workout/session-duration';
import { clampSeconds, getRestSnapshot, MAX_REST_SECONDS, MIN_REST_SECONDS } from '@/domains/workout/rest';
import { SessionDockMascot } from '@/components/reed/session/session-dock-mascot';
import { SessionMascotProvider } from '@/components/reed/session/session-mascot';
import { SessionWhisper } from '@/components/reed/session/session-whisper';
import { ReedSessionSheet, type SessionAskContext } from '@/components/reed/session/reed-session-sheet';
import { useMascot } from '@/components/reed/mascot';
import { StageRecedeProvider, useStageRecedeStyle } from '@/design/stage-recede';
import { reedSprings } from '@/design/motion';
import { reedSessionMetrics } from '@/design/system';
import * as haptics from '@/design/haptics';
import * as sounds from '@/design/sounds';
import Animated from 'react-native-reanimated';
import { useCallback, useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { ReedSwapFeedback, type ReedSwapSnapshot } from '@/components/reed/session/reed-swap-feedback';
import { analytics } from '@/lib/analytics';
import { ActivityIndicator, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useConvex, useQuery } from 'convex/react';
import type { Id } from '@/convex/_generated/dataModel';
import { api } from '@/convex/_generated/api';
import type { WorkoutEntryIntent } from '@/components/home/app-routes';
import type { WorkoutOp } from '@/domains/workout/live-workout-ops';
import { useReedTheme } from '@/design/provider';
import { AddExerciseSheet } from './workout-add-exercise-sheet';
import { ExercisePage } from './workout-exercise-page';
import { WorkoutSessionNotesSheet } from './workout-session-notes-sheet';
import { SessionClock, SessionStripActions, WorkoutSessionStrip } from './workout-session-status-strip';
import { SESSION_STRIP_ACTIONS_HEIGHT, SESSION_STRIP_HEIGHT } from './workout-session-status-strip.styles';
import { SessionDock } from './session-dock';
import { DOCK_ROW_HEIGHT, useExerciseDockSize } from './session-dock.styles';
import { FinishSessionSheet } from './finish-session-sheet';
import { SessionPanel } from './session-panel';
import { deriveNextAction } from './session-next-action';
import { styles } from './workout-surface.styles';
import type {
  CatalogItem,
  LiveCardioFinishSummary,
  TimelineRow,
  TimelineSet,
  WorkoutPage,
} from './workout-surface.types';
import { TimelinePage } from './workout-timeline-page';
import { useWorkoutNavigation } from './use-workout-navigation';
import { WorkoutHistoryScreen } from './workout-history-screen';
import { useWorkoutSetEditor } from './use-workout-set-editor';
import { newLocalId } from './workout-outbox';
import { useWorkoutSessionRuntime } from './workout-session-runtime';
import { usePrefetchedSessionInsights } from './use-prefetched-session-insights';
import { formatElapsedCompact, getErrorMessage } from './workout-surface.utils';
import { createPanelHandoff } from './panel-handoff';
import { closeLiveOverlay, liveOverlayForView, type LiveOverlay, type LiveOverlayKind } from './live-session-overlay';

// A second tap on a button that has just saved something is not a second set.
const DOUBLE_TAP_MS = 500;

/** For a button that saves once: the second half of a double tap does nothing. */
function createDoubleTapGuard() {
  let last = 0;
  return () => {
    const now = Date.now();
    if (now - last < DOUBLE_TAP_MS) return true;
    last = now;
    return false;
  };
}

function committedNow(exercise: Id<'liveSessionExercises'>) {
  return { exercise, at: Date.now() };
}
// How long after a set its whisper may still arrive. A set that syncs later has no moment left.
const WHISPER_WAIT_MS = 10_000;
// Clear of the card's own buttons: a whisper must not cover Another set.
const WHISPER_ABOVE_ACTIONS = 96;

type WorkoutSurfaceProps = {
  entryIntent: WorkoutEntryIntent | null;
  onBack: () => void;
  onEntryIntentHandled: () => void;
};

function WorkoutSurfaceContent({ entryIntent, onBack, onEntryIntentHandled }: WorkoutSurfaceProps) {
  const { theme } = useReedTheme();
  const exerciseDockSize = useExerciseDockSize();
  const stageStyle = useStageRecedeStyle();
  const sessionMascot = useMascot('watching');
  const [isReedOpen, setIsReedOpen] = useState(false);
  // Reed leaves the conversation sheet as it starts to close, not when it has finished, so she is back by the time it is gone.
  const [isReedClosing, setIsReedClosing] = useState(false);
  const [askContext, setAskContext] = useState<SessionAskContext | null>(null);
  const [committedSet, setCommittedSet] = useState<{ exercise: Id<'liveSessionExercises'>; at: number } | null>(null);
  useEffect(() => {
    if (!committedSet) return;
    const timer = setTimeout(() => setCommittedSet(null), WHISPER_WAIT_MS);
    return () => clearTimeout(timer);
  }, [committedSet]);
  const beforeSwap = useRef<ReedSwapSnapshot | null>(null);
  // Sheets open once the session panel has settled, so the two never fight over the stage. Reopening the
  // panel, or leaving the session, drops a choice that has not run yet.
  const [panelHandoff] = useState(() => createPanelHandoff(reedSprings.morph.duration));
  useEffect(() => () => panelHandoff.cancel(), [panelHandoff]);
  const afterPanel = panelHandoff.after;
  const handlePanelOpenChange = useCallback((open: boolean) => { if (open) panelHandoff.cancel(); }, [panelHandoff]);
  const [confirmedSwap, setConfirmedSwap] = useState<ReedSwapSnapshot | null>(null);
  const finishSwap = useCallback(() => {
    setConfirmedSwap(null);
  }, []);
  const insets = useSafeAreaInsets();
  const { clearLost, dispatch, lost, session } = useWorkoutSessionRuntime();
  const convex = useConvex();
  const serverIdOf = (id: Id<'liveSessionExercises'> | undefined) => session?.timeline.find(row => row.sessionExerciseId === id)?.serverExerciseId ?? null;
  const committedExerciseId = serverIdOf(committedSet?.exercise);
  const whisper = useQuery(
    api.reed.getSessionWhisper,
    committedSet && committedExerciseId && session?.session.sessionId
      ? { sessionId: session.session.sessionId, exerciseId: committedExerciseId, now: committedSet.at }
      : 'skip',
  );
  const reactedSet = useRef<string | null>(null);
  useEffect(() => {
    if (!whisper || whisper.eventId === reactedSet.current) return;
    reactedSet.current = whisper.eventId;
    sessionMascot.react(whisper.kind === 'pr' ? 'surprised' : whisper.kind === 'caution' ? 'concerned' : 'happy');
    sessionMascot.act(whisper.kind === 'pr' ? 'hop' : 'tick');
  }, [sessionMascot, whisper]);
  const { view, openHistory, openDraft, openActive, openSession, showPage, applyIntent } = useWorkoutNavigation();
  const page = view.kind === 'active' ? view.page : 'timeline';

  // One sheet over the session at a time (add, finish, notes or timing); see `live-session-overlay.ts`.
  const [overlay, setOverlay] = useState<LiveOverlay<TimingEdit>>(null);
  const openOverlay = useCallback((next: NonNullable<LiveOverlay<TimingEdit>>) => setOverlay(next), []);
  const closeOverlay = useCallback((kind: LiveOverlayKind) => setOverlay(current => closeLiveOverlay(current, kind)), []);
  const isAddSheetOpen = overlay?.kind === 'add';
  // Leaving the session closes its sheets and drops a pending panel choice, so neither reappears on return.
  if (liveOverlayForView(view.kind, overlay) !== overlay) setOverlay(liveOverlayForView(view.kind, overlay));
  useEffect(() => { if (view.kind !== 'active') panelHandoff.cancel(); }, [panelHandoff, view.kind]);
  const [isPickerInteracting, setIsPickerInteracting] = useState(false);
  const [localError, setErrorMessage] = useState<string | null>(null);
  const errorMessage = localError ?? lost;
  // The session just finished, so its recap celebrates once; leaving the recap clears it.
  const [justFinishedId, setJustFinishedId] = useState<Id<'liveSessions'> | null>(null);
  const [liveCardioFinishSummary, setLiveCardioFinishSummary] = useState<LiveCardioFinishSummary | null>(null);
  const {
    data: sessionInsights,
    error: sessionInsightsError,
    isLoading: isSessionInsightsLoading,
    refresh: refreshSessionInsights,
  } = usePrefetchedSessionInsights(session?.session.sessionId ?? null, session?.session.manualDurationSeconds);
  // While an exercise rests its sets stay editable, so the editor keeps a card under the timer.
  const editorCard = session?.activeCard.capture ?? session?.restCapture ?? null;
  const restCard = session?.activeCard.rest ?? null;
  const restRuntime = session?.restRuntime ?? null;
  const restExerciseId = session?.restRuntime?.sessionExerciseId;
  const restNextSetNumber = session?.restRuntime?.nextSetNumber;
  const liveCardioCard = session?.activeCard.liveCardio ?? null;
  const {
    activeSetEditor,
    editingSet,
    metricValues,
    setMetricValues,
    setOutcomeDetails,
    setSetOutcomeDetails,
    warmup,
    setWarmup,
    setEditingSet,
  } = useWorkoutSetEditor(editorCard);
  const captureCard = session?.activeCard.capture ?? (activeSetEditor ? editorCard : null);
  const captureKey = `${captureCard?.sessionExerciseId}|${captureCard?.currentSetNumber}|${captureCard?.exerciseCatalogId}|${editingSet?.setLogId}`;
  const restKey = `${restExerciseId}|${restNextSetNumber}`;
  const [previousCaptureKey, setPreviousCaptureKey] = useState(captureKey);
  const [previousRestKey, setPreviousRestKey] = useState(restKey);
  if (previousCaptureKey !== captureKey) {
    setPreviousCaptureKey(captureKey); setIsPickerInteracting(false); setErrorMessage(null);
  }
  if (previousRestKey !== restKey) {
    setPreviousRestKey(restKey);
    if (restExerciseId) { setIsPickerInteracting(false); setEditingSet(null); setErrorMessage(null); }
  }
  if (session === null && view.kind === 'active') {
    openHistory(); setEditingSet(null);
  }
  const [handledIntent, setHandledIntent] = useState<WorkoutEntryIntent | null>(null);
  if (entryIntent !== handledIntent && session !== undefined) {
    setHandledIntent(entryIntent ?? null);
    if (entryIntent) {
      applyIntent(entryIntent, Boolean(session));
      setOverlay(null); setErrorMessage(null);
    }
  }
  useEffect(() => {
    if (entryIntent && handledIntent === entryIntent) onEntryIntentHandled();
  }, [entryIntent, handledIntent, onEntryIntentHandled]);
  if (session && editingSet && !session.timeline.some(row =>
    row.sessionExerciseId === editingSet.sessionExerciseId && row.sets.some(setEntry => setEntry.setLogId === editingSet.setLogId))) setEditingSet(null);
  if (liveCardioFinishSummary && (liveCardioCard || page === 'timeline')) setLiveCardioFinishSummary(null);

  const completedSets = session?.timeline.reduce((total, row) => total + row.setCount, 0) ?? 0;

  const lastSetAt = latestSetTime(session?.timeline ?? []);
  const discardsOnFinish = !session || (!liveCardioCard && (session.timeline.length === 0 || (session.session.fromPlan && lastSetAt === null)));

  const closeAddSheet = () => closeOverlay('add');

  const [isDoubleTap] = useState(createDoubleTapGuard);

  /** Changes the workout. It is on screen when this returns; syncing is the outbox's job. */
  function change(op: WorkoutOp) {
    setErrorMessage(null);
    clearLost();
    try {
      return { workout: dispatch(op) };
    } catch (error) {
      haptics.warning();
      setErrorMessage(getErrorMessage(error));
      return null;
    }
  }

  function handleSaveSessionNotes(notes: string) {
    if (!change({ name: 'updateSessionNotes', args: { notes } })) return false;
    haptics.saved();
    closeOverlay('notes');
    return true;
  }

  function handleStartSession() {
    setErrorMessage(null);
    openDraft();
  }

  function handleSelectExercise(sessionExerciseId: Id<'liveSessionExercises'>) {
    if (!change({ name: 'selectExercise', args: { sessionExerciseId } })) return;
    setEditingSet(null);
    setLiveCardioFinishSummary(null);
    showPage('exercise');
  }

  function handleOpenSet(sessionExerciseId: Id<'liveSessionExercises'>, setEntry: TimelineSet) {
    if (!change({ name: 'selectExercise', args: { sessionExerciseId } })) return;
    setEditingSet({
      metrics: setEntry.metrics,
      sessionExerciseId,
      setLogId: setEntry.setLogId,
      setNumber: setEntry.setNumber,
      setOutcomeDetails: setEntry.setOutcomeDetails,
      warmup: setEntry.warmup,
    });
    setLiveCardioFinishSummary(null);
    showPage('exercise');
  }

  function handleAddExercises(items: CatalogItem[]) {
    if (items.length === 0 || isDoubleTap()) return;
    const startsSession = !session;
    closeAddSheet();
    const added = change({
      name: 'addExercises',
      args: { clientIds: items.map(() => newLocalId()), exerciseCatalogIds: items.map(item => item._id) },
      seeds: items.map(item => ({
        countUnit: item.countUnit,
        exerciseCatalogId: item._id,
        exerciseName: item.name,
        imageUrl: item.imageUrl,
        instructions: item.instructions,
        mainMuscleGroups: item.mainMuscleGroups,
        modifierCapabilities: item.modifierCapabilities,
        recipeKey: item.recipeKey,
        secondaryMuscleGroups: item.secondaryMuscleGroups,
      })),
    });
    if (!added) return;
    if (startsSession) {
      analytics.workoutSessionStarted();
      sounds.workoutStarted();
      haptics.light();
    } else haptics.saved();
    analytics.exerciseAdded(items.length > 1 ? { addMode: 'bulk', exerciseCount: items.length } : undefined);
    openActive();
  }

  function handleRemoveExercise(sessionExerciseId: Id<'liveSessionExercises'>) {
    if (change({ name: 'removeExercise', args: { sessionExerciseId } })) haptics.saved();
  }

  async function handleReorderTimeline(orderedSessionExerciseIds: Id<'liveSessionExercises'>[]) {
    if (!change({ name: 'reorderExercises', args: { orderedSessionExerciseIds } })) return false;
    haptics.selection();
    return true;
  }

  function handleCaptureSwipeRight(afterSet: 'rest' | 'nextExercise' = 'rest') {
    if (!captureCard || isDoubleTap()) return;

    if (activeSetEditor) {
      if (!change({ name: 'updateSet', args: { metrics: metricValues, setLogId: activeSetEditor.setLogId, setOutcomeDetails, warmup } })) return;
      haptics.saved();
      setEditingSet(null);
      return;
    }

    const { sessionExerciseId } = captureCard;
    const hasNext = getNextTimelineExerciseId(session?.timeline ?? [], sessionExerciseId) !== null;
    if (!change({ name: 'logSet', args: { afterSet, clientId: newLocalId(), metrics: metricValues, sessionExerciseId, setOutcomeDetails, warmup } })) return;
    haptics.saved();
    setCommittedSet(committedNow(sessionExerciseId));
    sessionMascot.act('tick');
    // Finishing an exercise with nothing queued lands on the timeline, where adding or finishing is one tap.
    if (afterSet === 'nextExercise' && !hasNext) showPage('timeline');
    analytics.workoutSetLogged({ setNumber: captureCard.currentSetNumber, warmup });
  }

  function handleStartLiveCardio(sessionExerciseId: Id<'liveSessionExercises'>) {
    if (!change({ name: 'startLiveCardio', args: { sessionExerciseId } })) return;
    haptics.toggle(true);
    setEditingSet(null);
    setLiveCardioFinishSummary(null);
  }

  function handleToggleLiveCardioRunning() {
    if (!liveCardioCard) return;
    if (change({ name: liveCardioCard.isRunning ? 'pauseLiveCardio' : 'resumeLiveCardio', args: {} })) haptics.toggle(!liveCardioCard.isRunning);
  }

  function handleAdjustLiveCardioMetric(key: string, delta: number) {
    const field = liveCardioCard?.trackedFields.find(field => field.key === key);
    if (!field || !liveCardioCard) return;
    const current = liveCardioCard.trackedMetrics[key] ?? field.defaultValue;
    const changed = normalizeMetricValueForField(field, current + delta) !== current;
    if (change({ name: 'adjustLiveCardioMetric', args: { delta, key } }) && changed) haptics.selection();
  }

  function handleFinishLiveCardio(elapsedSeconds: number) {
    if (!liveCardioCard) return;
    const nextExerciseId = getNextTimelineExerciseId(session?.timeline ?? [], liveCardioCard.sessionExerciseId);
    const finished = change({ name: 'finishLiveCardio', args: { clientId: newLocalId() } });
    const recorded = finished?.workout && setsOf(finished.workout, liveCardioCard.sessionExerciseId).at(-1);
    if (!recorded) return;
    setEditingSet(null);
    haptics.saved();
    setLiveCardioFinishSummary({
      imageUrl: liveCardioCard.imageUrl,
      elapsedSeconds,
      exerciseName: liveCardioCard.exerciseName,
      nextExerciseId,
      summary: summarizeMetrics(recorded.recipeKey, recorded.metrics),
    });
  }

  function handleOpenNextExerciseAfterLiveCardio() {
    if (liveCardioFinishSummary?.nextExerciseId) handleSelectExercise(liveCardioFinishSummary.nextExerciseId);
  }

  function handleDeleteSet(setLogId: Id<'activityLogs'>) {
    if (!change({ name: 'deleteSet', args: { setLogId } })) return;
    haptics.saved();
    if (editingSet?.setLogId === setLogId) setEditingSet(null);
  }

  /** `durationSeconds` is the length the user chose over the clock's, for a session left open too long. */
  function handleFinishSession(durationSeconds?: number) {
    closeOverlay('finish');
    setEditingSet(null);
    if (!session) {
      openHistory();
      return;
    }
    const { sessionId, startedAt } = session.session;
    // A run still on the clock is saved as a set too.
    const totalSets = completedSets + (liveCardioCard ? 1 : 0);
    // Queued before the session disappears, so the Lock Screen keeps a "Workout saved" card instead
    // of the activity just vanishing. A workout with nothing in it is deleted, so it gets no card.
    if (completedSets > 0) {
      const seconds = durationSeconds ?? (Date.now() - startedAt) / 1000;
      void endWorkoutActivity({ minutes: Math.max(1, Math.round(seconds / 60)) });
    }
    if (!change({ name: 'finishSession', args: { durationSeconds } })) return;
    if (!discardsOnFinish) {
      if (totalSets > 0) { haptics.success(); sounds.workoutCompleted(sessionId ?? String(startedAt)); }
      analytics.workoutSessionFinished({ exerciseCount: session.timeline.length, totalSets });
    }
    // A finished session ends on its recap, which the backend writes; without a connection it is listed as on its way.
    if (discardsOnFinish || !sessionId || !convex.connectionState().isWebSocketConnected) openHistory();
    else { setJustFinishedId(sessionId); openSession(sessionId); }
  }

  function handleDiscardSession() {
    if (!change({ name: 'discardSession', args: {} })) return;
    haptics.saved();
    closeOverlay('finish');
    setEditingSet(null);
    openHistory();
  }

  function handleCancelLiveCardio() {
    if (change({ name: 'cancelLiveCardio', args: {} })) haptics.light();
  }

  /** Stays on the exercise: the next set's capture card takes the timer's place. */
  function handleEndRest() {
    if (change({ name: 'endRest', args: {} })) haptics.light();
  }

  /** Done with this exercise from rest: open the next queued one, or land on the timeline. */
  function handleRestMoveOn() {
    const nextExerciseId = restCard ? getNextTimelineExerciseId(session?.timeline ?? [], restCard.sessionExerciseId) : null;
    handleEndRest();
    if (nextExerciseId) change({ name: 'selectExercise', args: { sessionExerciseId: nextExerciseId } });
    else showPage('timeline');
  }

  function handleToggleRestRunning() {
    if (!restCard) return;
    const { isRunning } = getRestSnapshot(restCard);
    if (change({ name: 'updateRestProcess', args: { mode: 'toggleRunning' } })) haptics.toggle(!isRunning);
  }

  function handleAdjustRest(deltaSeconds: number) {
    const remaining = restCard ? getRestSnapshot(restCard).remainingSeconds : null;
    const changed = remaining !== null && clampSeconds(remaining + deltaSeconds, MIN_REST_SECONDS, MAX_REST_SECONDS) !== remaining;
    if (change({ name: 'updateRestProcess', args: { deltaSeconds, mode: 'adjustBy' } }) && changed) haptics.selection();
  }

  function handlePresetRest(durationSeconds: number) {
    const remaining = restCard ? getRestSnapshot(restCard).remainingSeconds : null;
    if (change({ name: 'updateRestProcess', args: { durationSeconds, mode: 'setDuration' } })
      && (remaining !== durationSeconds || restCard?.durationSeconds !== durationSeconds)) haptics.selection();
  }

  function openReed(fromWhisper: boolean) {
    if (!session) return;
    const { sessionId } = session.session;
    if (!sessionId) {
      setErrorMessage('Reed needs a connection to talk.');
      return;
    }
    const openExerciseId =
      fromWhisper && committedSet
        ? committedSet.exercise
        : (captureCard?.sessionExerciseId ?? restRuntime?.sessionExerciseId ?? liveCardioCard?.sessionExerciseId);
    const row = session.timeline.find((row) => row.sessionExerciseId === openExerciseId);
    const exerciseId = row?.serverExerciseId;
    beforeSwap.current =
      row && exerciseId ? { exerciseId, title: row.exerciseName, metrics: { ...metricValues } } : null;
    const setNumber =
      fromWhisper && whisper
        ? whisper.setIndex + 1
        : (activeSetEditor?.setNumber ?? captureCard?.currentSetNumber ?? restRuntime?.nextSetNumber);
    setAskContext({
      message: {
        sessionId,
        ...(exerciseId ? { exerciseId } : {}),
        ...(setNumber !== undefined ? { setIndex: setNumber - 1 } : {}),
      },
      label: row ? `${row.exerciseName}${setNumber ? ` · set ${setNumber}` : ''}` : 'Your session',
      ...(fromWhisper && whisper ? { whisper: whisper.text } : {}),
    });
    setIsReedClosing(false);
    setIsReedOpen(true);
  }

  // Content starts below the session strip; the strip itself is placed by `WorkoutSessionStrip`.
  // A live session's timeline has Finish and Notes in a second row of the strip, so its content starts lower.
  const hasStripActions = view.kind === 'active' && page === 'timeline';
  const contentTopInset = insets.top + theme.spacing.lg + SESSION_STRIP_HEIGHT + (hasStripActions ? SESSION_STRIP_ACTIONS_HEIGHT : 0) + theme.spacing.sm;
  const dockBottom = insets.bottom + theme.spacing.xs;

  function renderSessionChrome({
    children,
    dock,
    overlays,
    strip,
  }: {
    children: ReactNode;
    dock?: ReactNode;
    overlays?: ReactNode;
    strip: ComponentProps<typeof WorkoutSessionStrip>;
  }) {
    return (
      <View style={styles.root}>
        <Animated.View style={[styles.activeWorkoutShell, stageStyle]}>
          <ReedSwapFeedback before={confirmedSwap} onFinished={finishSwap}>
            <View style={styles.activeWorkoutPage}>{children}</View>
          </ReedSwapFeedback>
          {dock}
        </Animated.View>
        <WorkoutSessionStrip {...strip} />
        {session ? (
          <>
            <SessionWhisper
              value={whisper ?? null}
              bottom={dockBottom + DOCK_ROW_HEIGHT + (page === 'exercise' ? WHISPER_ABOVE_ACTIONS : theme.spacing.xs)}
              left={theme.spacing.chromeGutter + (page === 'exercise' ? exerciseDockSize : reedSessionMetrics.dock) * 0.7}
              allowed={!isReedOpen && !isPickerInteracting && page === 'exercise'}
              onOpen={() => openReed(true)}
            />
            <ReedSessionSheet
              open={isReedOpen}
              context={askContext}
              onClose={() => { setIsReedOpen(false); setIsReedClosing(false); }}
              onClosing={() => setIsReedClosing(true)}
              onApplied={(exerciseId) => {
                if (beforeSwap.current?.exerciseId === exerciseId) setConfirmedSwap(beforeSwap.current);
                sessionMascot.react('happy');
                sessionMascot.act('tick');
              }}
            />
          </>
        ) : null}
        {overlays}
      </View>
    );
  }

  if (session === undefined) {
    return (
      <View style={styles.loadingState}>
        <ActivityIndicator color={String(theme.colors.accent)} />
      </View>
    );
  }

  const addExerciseSheet = (
    <AddExerciseSheet
      isOpen={isAddSheetOpen}
      onAdd={handleAddExercises}
      onClose={closeAddSheet}
    />
  );

  if (session === null && view.kind === 'draft') {
    return renderSessionChrome({
      children: (
        <TimelinePage
          activeRestCard={null}
          contentTopInset={contentTopInset}
          errorMessage={errorMessage}
          exercises={null}
          timeline={[]}
        />
      ),
      dock: (
        <SessionDock
          mascot={<SessionDockMascot hidden={false} mascot={sessionMascot} />}
          next={{ kind: 'add' }}
          onAdd={() => openOverlay({ kind: 'add' })}
          onNext={() => openOverlay({ kind: 'add' })}
          page="timeline"
          restCard={null}
        />
      ),
      overlays: addExerciseSheet,
      strip: {
        lead: <SessionClock fallback="New" />,
        onBack: () => {
          setOverlay(null);
          openHistory();
        },
        sets: '0 sets',
      },
    });
  }

  if (session === null || view.kind !== 'active') {
    return <WorkoutHistoryScreen
      selectedEndedSessionId={view.kind === 'past-session' ? view.sessionId : null}
      onOpenSession={openSession}
      onShowHistory={() => { setJustFinishedId(null); openHistory(); }}
      onResume={openActive}
      onFinishOld={() => { openActive(); openOverlay({ kind: 'finish' }); }}
      justFinishedId={justFinishedId}
      onStart={handleStartSession}
      onBack={onBack}
      contentTopInset={contentTopInset}
      mascot={sessionMascot}
      renderSessionChrome={renderSessionChrome}
    />;
  }

  const nextAction = deriveNextAction({
    capture: captureCard,
    liveCardio: liveCardioCard,
    rest: restCard,
    timeline: session.timeline,
  });
  const position = captureCard
    ? `${captureCard.exerciseName} · set ${captureCard.currentSetNumber}`
    : (restCard?.exerciseName ?? liveCardioCard?.exerciseName ?? null);

  const renderWorkoutPage = (targetPage: WorkoutPage) =>
    targetPage === 'timeline' ? (
      <TimelinePage
        activeRestCard={restRuntime}
        contentTopInset={contentTopInset}
        errorMessage={errorMessage}
        exercises={{
          onDeleteSet: handleDeleteSet,
          onOpenExercise: handleSelectExercise,
          onOpenSet: handleOpenSet,
          onReorderTimeline: handleReorderTimeline,
          onRemoveExercise: handleRemoveExercise,
        }}
        timeline={session.timeline}
      />
    ) : (
      <ExercisePage
        history={{
          exercise: session.timeline.find(row => row.sessionExerciseId === (captureCard?.sessionExerciseId ?? restCard?.sessionExerciseId ?? liveCardioCard?.sessionExerciseId)) ?? null,
          onCancelEdit: () => setEditingSet(null),
        }}
        contentTopInset={contentTopInset}
        capture={{
          card: captureCard,
          editingSetNumber: activeSetEditor?.setNumber ?? null,
          errorMessage,
          isEditingSet: Boolean(activeSetEditor),
          isPickerInteracting,
          metricValues,
          onCaptureSwipeRight: handleCaptureSwipeRight,
          onSetOutcomeDetailsChange: setSetOutcomeDetails,
          onPickerInteractionEnd: () => setIsPickerInteracting(false),
          onPickerInteractionStart: () => setIsPickerInteracting(true),
          onUpdateMetric: (key, nextValue) =>
            setMetricValues((current) => ({
              ...current,
              [key]: nextValue,
            })),
          onWarmupToggle: () => setWarmup((current) => !current),
          setOutcomeDetails,
          warmup,
        }}
        liveCardio={{
          card: liveCardioCard,
          errorMessage,
          finishSummary: liveCardioFinishSummary,
          onAdjustMetric: handleAdjustLiveCardioMetric,
          onCancel: handleCancelLiveCardio,
          onFinish: handleFinishLiveCardio,
          onOpenNextExercise: handleOpenNextExerciseAfterLiveCardio,
          onStart: handleStartLiveCardio,
          onToggleRunning: handleToggleLiveCardioRunning,
        }}
        navigation={{
          onBackToTimeline: () => {
            setEditingSet(null);
            setLiveCardioFinishSummary(null);
            showPage('timeline');
          },
        }}
        rest={{
          card: restCard,
          errorMessage,
          onAdjust: handleAdjustRest,
          onMoveOn: handleRestMoveOn,
          nextExerciseName: restCard ? session.timeline.find(row => row.sessionExerciseId === getNextTimelineExerciseId(session.timeline, restCard.sessionExerciseId))?.exerciseName ?? null : null,
          onPreset: handlePresetRest,
          onSwipeLeft: handleEndRest,
          onSwipeRight: handleEndRest,
          onToggleRunning: handleToggleRestRunning,
        }}
      />
    );

  const saveTiming: SaveTiming = {
    date: async startedAt => dispatch({ name: 'setSessionTiming', args: { startedAt } }),
    duration: async durationSeconds => dispatch({ name: 'setSessionDuration', args: { durationSeconds } }),
  };

  function handleStatusStripBack() {
    // Workout has a local landing level plus the active session level.
    // Nested exercise/rest/live-cardio surfaces return to the session timeline first.
    if (page === 'timeline') {
      openHistory();
      return;
    }

    setEditingSet(null);
    setLiveCardioFinishSummary(null);
    showPage('timeline');
  }

  const mascot = <SessionDockMascot hidden={isReedOpen && !isReedClosing} mascot={sessionMascot} onTalk={() => openReed(false)} size={page === 'exercise' ? exerciseDockSize : reedSessionMetrics.dock} />;

  const panelExerciseId = captureCard?.sessionExerciseId ?? restCard?.sessionExerciseId ?? liveCardioCard?.sessionExerciseId ?? null;
  const panelSetCount = session.timeline.find(row => row.sessionExerciseId === panelExerciseId)?.sets.length ?? 0;
  const hasLoggedSets = session.timeline.some(row => row.sets.length > 0);
  const panelPeekHeight = page === 'timeline'
    ? reedSessionMetrics.panelPeekBase + (hasLoggedSets ? reedSessionMetrics.panelGlanceBody : 0)
    : reedSessionMetrics.panelPeekBase
      + Math.min(4, session.timeline.length) * reedSessionMetrics.panelExerciseRow
      + (panelSetCount ? reedSessionMetrics.panelExerciseRow + Math.min(4, panelSetCount) * reedSessionMetrics.panelSetRow : 0);

  return renderSessionChrome({
    children: renderWorkoutPage(page),
    dock: page === 'timeline' ? (
      <SessionDock
        mascot={mascot}
        next={nextAction}
        onAdd={() => openOverlay({ kind: 'add' })}
        onNext={() => {
          if (nextAction.kind === 'start') handleSelectExercise(nextAction.exerciseId);
          else showPage('exercise');
        }}
        page="timeline"
        restCard={nextAction.kind === 'open' ? restRuntime : null}
      />
    ) : (
      <SessionDock mascot={mascot} page="exercise" />
    ),
    overlays: (
      <>
        {addExerciseSheet}
        <WorkoutTimingEditor editing={overlay?.kind === 'timing' ? overlay.edit : null} onClose={() => closeOverlay('timing')} save={saveTiming} timing={session.session} />
        <FinishSessionSheet
          sessionId={session.session.sessionId}
          discardsOnFinish={discardsOnFinish}
          exerciseCount={session.timeline.length}
          fromPlan={session.session.fromPlan}
          lastSetAt={lastSetAt}
          loggedSeconds={loggedWorkSeconds(session.timeline.flatMap(row => row.sets))}
          manualDurationSeconds={session.session.manualDurationSeconds}
          onClose={() => closeOverlay('finish')}
          onDiscard={handleDiscardSession}
          onFinish={handleFinishSession}
          open={overlay?.kind === 'finish'}
          startedAt={session.session.startedAt}
        />
        <WorkoutSessionNotesSheet
          sessionId={String(session.session.startedAt)}
          initialNotes={session.session.userNotes ?? ''}
          isOpen={overlay?.kind === 'notes'}
          onClose={() => closeOverlay('notes')}
          onSave={handleSaveSessionNotes}
        />
      </>
    ),
    strip: {
      actions: page === 'timeline' ? (
        <SessionStripActions
          hasNotes={Boolean(session.session.userNotes?.trim())}
          onFinish={() => openOverlay({ kind: 'finish' })}
          onNotes={() => openOverlay({ kind: 'notes' })}
        />
      ) : undefined,
      lead: <SessionClock manualDurationSeconds={session.session.manualDurationSeconds} startedAt={session.session.startedAt} />,
      onBack: handleStatusStripBack,
      onPanelOpenChange: handlePanelOpenChange,
      panelPeekHeight,
      panelFullHeight: session.timeline.some(row => row.sets.length) ? undefined : reedSessionMetrics.panelFullBase,
      panel: controls => (
        <SessionPanel
          controls={controls}
          workout={{
            page,
            timeline: session.timeline,
            activeExerciseId: panelExerciseId,
            onOpenExercise: exercise => { controls.close(); afterPanel(() => handleSelectExercise(exercise.sessionExerciseId)); },
            onOpenSet: (exercise, set) => { controls.close(); afterPanel(() => handleOpenSet(exercise.sessionExerciseId, set)); },
          }}
          session={{
            durationFallback: formatElapsedCompact(session.session.startedAt, Date.now()),
            discardsOnFinish,
            exerciseCount: session.timeline.length,
            insights: sessionInsights,
            insightsError: sessionInsightsError,
            insightsLoading: isSessionInsightsLoading,
            notes: session.session.userNotes ?? '',
            timing: session.session,
          }}
          actions={{
            onFinish: () => { controls.close(); afterPanel(() => openOverlay({ kind: 'finish' })); },
            onOpenNotes: () => { controls.close(); afterPanel(() => openOverlay({ kind: 'notes' })); },
            onEditDuration: () => { controls.close(); afterPanel(() => openOverlay({ kind: 'timing', edit: { part: 'duration', openedAt: Date.now() } })); },
            onEditDate: () => { controls.close(); afterPanel(() => openOverlay({ kind: 'timing', edit: { part: 'date', openedAt: Date.now() } })); },
            onRefreshInsights: refreshSessionInsights,
          }}
        />
      ),
      position,
      sets: `${completedSets} ${completedSets === 1 ? 'set' : 'sets'}`,
    },
  });
}

/** When the most recent set in the session was logged, or null if none was. */
function latestSetTime(timeline: TimelineRow[]) {
  let latest: number | null = null;
  for (const row of timeline) for (const setEntry of row.sets) if (latest === null || setEntry.loggedAt > latest) latest = setEntry.loggedAt;
  return latest;
}

function getNextTimelineExerciseId(
  timeline: TimelineRow[],
  currentId: Id<'liveSessionExercises'>,
): Id<'liveSessionExercises'> | null {
  const currentIndex = timeline.findIndex((row) => row.sessionExerciseId === currentId);

  if (currentIndex < 0) {
    return null;
  }

  const nextRow = timeline[currentIndex + 1];
  return nextRow?.sessionExerciseId ?? null;
}

export function WorkoutSurface(props: WorkoutSurfaceProps) {
  return (
    <StageRecedeProvider>
      <SessionMascotProvider>
        <WorkoutSurfaceContent {...props} />
      </SessionMascotProvider>
    </StageRecedeProvider>
  );
}
