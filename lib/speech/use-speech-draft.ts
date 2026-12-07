import { useCallback, useEffect, useMemo, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo, AppState, Platform } from 'react-native';
import { soundPolicy } from '@/design/sounds';
import { useAuth } from '@clerk/expo';
import { RecordingPresets, useAudioRecorder, useAudioRecorderState, type RecordingStatus } from 'expo-audio';
import { clearLocalSpeechRecording, startLocalSpeechRecording, stopLocalSpeechRecording, type SpeechCapture } from './audio-recording';
import { transcribeLocalSpeechRecording, type SpeechTranscriptionActor } from './transcription-api';
import { withTranscriptionSlot } from './transcription-slots';
import { createSpeechJournalStorage } from './journal-storage';
import { DictationSession, newSpeechId, type ClipJob } from './dictation-session';
import { MAX_SPEECH_BYTES, MAX_RECORDING_MS } from './limits';

export type SpeechDraftStatus = 'failed' | 'idle' | 'listening' | 'transcribing' | 'starting' | 'finalizing';
export type SpeechDraftState = {
  error: string | null; status: SpeechDraftStatus; voiceLevel: number;
  capture: 'idle' | 'starting' | 'recording' | 'finalizing'; jobs: ClipJob[]; blocked: boolean; canStart: boolean;
  elapsedMs: number; remainingMs: number; warning: 'gentle' | 'ending' | null;
  loaded: boolean; saving: boolean; storageError: string | null; notice: string | null;
  /** Recording, but nothing above room level for a few seconds. */
  quiet: boolean;
  /** Increments each time a clip is dropped because nothing was heard. */
  silentClips: number;
};
// Normalized meter level (see normalizeMeteringLevel). 0.2 is about -44 dBFS: room tone, not speech.
const SILENT_LEVEL = 0.2;
const QUIET_AFTER_MS = 2500;
// Only judge silence when the platform actually reported levels; never drop audio for a missing meter.
const MIN_METER_SAMPLES = 5;
const RECORDING_OPTIONS = { ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true,
  android: { ...RecordingPresets.HIGH_QUALITY.android, maxFileSize: MAX_SPEECH_BYTES } };
type Options = {
  destinationId?: string; initialText?: string; maxLength?: number; separator?: string;
  onDraftChange?: (text: string, source: 'typed' | 'voice') => void;
  onError?: (message: string) => void;
};
type CaptureOperation = {
  id: string; session: DictationSession; controller: AbortController;
  start: Promise<SpeechCapture>; capture?: SpeechCapture; terminal?: RecordingStatus; finalizing?: Promise<void>;
  peak: number; samples: number; loudAt: number;
};

export function useSpeechDraft(actor: SpeechTranscriptionActor, onText: (text: string) => void, options: Options = {}) {
  const { getToken, userId, isSignedIn } = useAuth();
  const ownerId = isSignedIn === false ? null : userId ?? null;
  const destination = options.destinationId ?? actor;
  const current = useRef({ getToken, ownerId, destination, onText, options });
  useLayoutEffect(() => { current.current = { getToken, ownerId, destination, onText, options }; });
  const session = useMemo(() => new DictationSession({
    ownerId: ownerId ?? 'signed-out', destination, initialText: options.initialText ?? '', maxLength: options.maxLength, separator: options.separator,
    storage: createSpeechJournalStorage(ownerId ?? 'signed-out', destination),
  // Initial text seeds a new destination only. Callback/keystroke changes never replace the session owner.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [ownerId, destination, actor]);
  useLayoutEffect(() => {
    session.setTranscriber((job, signal) => withTranscriptionSlot(signal, () => transcribeLocalSpeechRecording({ actor, recording: job.recording, clipId: job.id, signal,
      getToken: async () => {
        if (!ownerId || current.current.ownerId !== ownerId || current.current.destination !== destination) return null;
        const token = await current.current.getToken({ template: 'convex', skipCache: true });
        return current.current.ownerId === ownerId && current.current.destination === destination ? token : null;
      } })));
  }, [session, ownerId, destination, actor]);
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  const operation = useRef<CaptureOperation | null>(null);
  const finishEvent = useRef<(status: RecordingStatus) => void>(() => {});
  const recorder = useAudioRecorder(RECORDING_OPTIONS, event => finishEvent.current(event));
  const recorderState = useAudioRecorderState(recorder, 80);
  const [soundOwner] = useState(() => Symbol('speech-sounds'));
  const [captureError, setCaptureError] = useState<string | null>(null);
  const sameOwner = useCallback(() => current.current.ownerId === ownerId && current.current.destination === destination, [ownerId, destination]);

  const finalize = useCallback((op: CaptureOperation, reason?: string) => {
    if (op.finalizing) return op.finalizing;
    op.session.setCapture('finalizing');
    op.finalizing = (async () => {
      try {
        const capture = op.capture ?? await op.start;
        const recording = await stopLocalSpeechRecording(recorder, capture, op.terminal);
        if (op.samples >= MIN_METER_SAMPLES && op.peak < SILENT_LEVEL) {
          // Nothing above room level the whole time: no upload, no failed clip to resolve.
          await clearLocalSpeechRecording(recording);
          op.session.markSilent();
          AccessibilityInfo.announceForAccessibility('No sound was recorded. Nothing was added.');
          return;
        }
        await op.session.addClip(op.id, recording);
        op.session.setNotice(reason ?? null);
        AccessibilityInfo.announceForAccessibility('Recording finished. Transcribing your clip.');
      } catch (error) {
        const uncaptured = !op.capture && (op.controller.signal.aborted || (error instanceof Error && 'code' in error && error.code === 'permission_denied'));
        if (uncaptured) return;
        if (error instanceof Error && 'code' in error && error.code === 'empty_recording') {
          // An accidental tap is not a failure. Nothing was said, so nothing is kept.
          AccessibilityInfo.announceForAccessibility('Recording too short. Nothing was added.');
          return;
        }
        op.session.setNotice('Could not finalize this capture. No substitute audio was used.');
        if (sameOwner()) setCaptureError('Could not recover this recording. Try another clip.');
      } finally {
        soundPolicy.setRecording(soundOwner, false);
        op.session.setCapture('idle');
        if (operation.current === op) operation.current = null;
      }
    })();
    return op.finalizing;
  }, [recorder, sameOwner, soundOwner]);

  const stop = useCallback(async () => {
    const op = operation.current;
    if (op) await finalize(op);
  }, [finalize]);
  useLayoutEffect(() => {
  finishEvent.current = event => {
    const op = operation.current;
    if (!op?.capture || op.finalizing || (!event.isFinished && !event.hasError && !event.mediaServicesDidReset)) return;
    if (op.capture && event.id !== op.capture.recorderId) return;
    if (op.capture?.preparedUri && event.url && event.url !== op.capture.preparedUri) return;
    // Recorder IDs are reused across clips. A late completion without its old URL
    // must never stop a new capture that is still live on that recorder.
    try {
      const actual = recorder.getStatus();
      if (actual.isRecording && !actual.mediaServicesDidReset) return;
    } catch { /* A reset can invalidate the recorder; the immutable native URI remains owned. */ }
    op.terminal = event;
    void finalize(op, event.hasError || event.mediaServicesDidReset ? 'Recording was interrupted. The captured audio was kept where readable.' : 'Recording ended. Review the transcript before sending.');
  };
  }, [finalize, recorder]);
  const start = useCallback(async () => {
    if (!ownerId || !sameOwner() || !session.canStart() || operation.current) return;
    session.setCapture('starting'); setCaptureError(null);
    const id = newSpeechId();
    const controller = new AbortController();
    soundPolicy.setRecording(soundOwner, true);
    const starting = startLocalSpeechRecording(recorder, id, controller.signal);
    const op: CaptureOperation = { id, session, controller, start: starting, peak: 0, samples: 0, loudAt: Date.now() };
    operation.current = op;
    try {
      op.capture = await starting;
      if (controller.signal.aborted || !sameOwner()) { await finalize(op); return; }
      if (!op.finalizing) {
        session.setCapture('recording');
        AccessibilityInfo.announceForAccessibility('Recording started.');
      }
    } catch (error) {
      soundPolicy.setRecording(soundOwner, false);
      session.setCapture('idle');
      if (operation.current === op) operation.current = null;
      const permissionHandled = error instanceof Error && 'code' in error && error.code === 'permission_denied';
      if (sameOwner() && !permissionHandled && !controller.signal.aborted) {
        const message = 'Could not start recording. Check microphone access and try again.';
        setCaptureError(message); current.current.options.onError?.(message);
      }
    }
  }, [ownerId, sameOwner, session, recorder, soundOwner, finalize]);

  useEffect(() => {
    if (ownerId) void session.resume();
    return () => {
      session.suspend();
      const op = operation.current;
      if (op?.session === session) {
        op.controller.abort();
        // Preserve readable finalized audio even when its editor has closed. No late draft callback.
        void finalize(op);
      }
    };
  }, [session, ownerId, finalize]);

  // The journal is the draft authority. It contains insertion receipts and manual edits together.
  const delivered = useRef(new Set<string>());
  useEffect(() => {
    if (!snapshot.loaded || !sameOwner()) return;
    const latest = session.getSnapshot().journal;
    if (current.current.options.onDraftChange) current.current.options.onDraftChange(latest.text, latest.source);
    else for (const job of latest.jobs) {
      if (job.status === 'delivered' && job.result && !delivered.current.has(job.id)) {
        delivered.current.add(job.id); current.current.onText(job.result.text);
      }
    }
  }, [snapshot.journal, snapshot.loaded, sameOwner, session]);

  useEffect(() => {
    const reconcile = () => {
      const op = operation.current;
      if (!op?.capture || op.finalizing) return;
      const elapsed = Math.max(0, Date.now() - op.capture.startedAt);
      if (op.session.tick(elapsed)) { void finalize(op, 'Recording reached 10:30 and stopped. Nothing was sent.'); return; }
      try {
        const actual = recorder.getStatus();
        if (actual.mediaServicesDidReset || (!actual.isRecording && elapsed > 1500)) void finalize(op, 'Recording was interrupted. Review the captured clip.');
      } catch { void finalize(op, 'The recorder was interrupted.'); }
    };
    const timer = setInterval(reconcile, 1000);
    const lifecycle = AppState.addEventListener('change', state => {
      const op = operation.current;
      if (state !== 'active' && op?.capture) void finalize(op, 'Recording stopped when the app left the foreground.');
      else reconcile();
    });
    const visibility = () => {
      if (document.visibilityState === 'hidden') {
        const op = operation.current;
        if (op?.capture) void finalize(op, 'Recording stopped when the page was hidden.');
      } else reconcile();
    };
    if (Platform.OS === 'web' && typeof document !== 'undefined') document.addEventListener('visibilitychange', visibility);
    return () => { clearInterval(timer); lifecycle.remove(); if (Platform.OS === 'web' && typeof document !== 'undefined') document.removeEventListener('visibilitychange', visibility); };
  }, [finalize, recorder]);
  // Level history for this capture: silence detection at stop and the live "not hearing you" cue.
  const [quiet, setQuiet] = useState(false);
  useEffect(() => {
    const op = operation.current;
    const metering = recorderState.metering;
    if (!op?.capture || op.finalizing || snapshot.capture !== 'recording') { setQuiet(false); return; }
    if (typeof metering !== 'number' || !Number.isFinite(metering)) return;
    const level = normalizeMeteringLevel(metering);
    op.samples++; op.peak = Math.max(op.peak, level);
    if (level >= SILENT_LEVEL) op.loudAt = Date.now();
    setQuiet(op.samples >= MIN_METER_SAMPLES && Date.now() - Math.max(op.loudAt, op.capture.startedAt) > QUIET_AFTER_MS);
  }, [recorderState.metering, recorderState.durationMillis, snapshot.capture]);
  useEffect(() => {
    if (quiet) AccessibilityInfo.announceForAccessibility('Not hearing any sound.');
  }, [quiet]);
  useEffect(() => {
    // Composers show these states visually; screen readers still hear what happened.
    if (snapshot.notice) AccessibilityInfo.announceForAccessibility(snapshot.notice);
  }, [snapshot.notice]);
  useEffect(() => {
    if (snapshot.warning) AccessibilityInfo.announceForAccessibility(snapshot.warning === 'ending'
      ? 'Recording ends at ten minutes thirty seconds. Finish your thought.' : 'Five minutes recorded. You can finish this thought and start another clip.');
  }, [snapshot.warning]);

  const jobs = useMemo(() => snapshot.journal.jobs.filter(job => job.status !== 'delivered' && job.status !== 'discarded'), [snapshot.journal.jobs]);
  const failed = jobs.find(job => job.status === 'failed' || job.status === 'overflow');
  const status: SpeechDraftStatus = snapshot.capture === 'starting' ? 'starting' : snapshot.capture === 'finalizing' ? 'finalizing'
    : snapshot.capture === 'recording' ? 'listening' : failed ? 'failed' : jobs.length ? 'transcribing' : 'idle';
  return {
    start, stop, retry: useCallback((id?: string) => session.retry(id), [session]),
    reset: useCallback(() => session.reset(), [session]),
    discard: useCallback((id: string) => session.discard(id), [session]),
    resolveOverflow: useCallback((id: string, text: string) => session.resolveOverflow(id, text), [session]),
    retryStorage: useCallback(() => session.retryStorage(), [session]),
    /** Storage first, then every failed clip. Overflow needs the editor's own resolution. */
    retryUnresolved: useCallback(async () => {
      if (session.getSnapshot().storageError) await session.retryStorage();
      await Promise.all(session.getSnapshot().journal.jobs.filter(job => job.status === 'failed').map(job => session.retry(job.id)));
    }, [session]),
    changeText: useCallback((text: string, source: 'typed' | 'voice' = 'typed') => session.changeText(text, source), [session]),
    canSend: useCallback(() => sameOwner() && !session.getSnapshot().blocked, [session, sameOwner]),
    state: { error: snapshot.storageError ?? failed?.error ?? captureError, status,
      capture: snapshot.capture, jobs, blocked: !ownerId || snapshot.blocked, canStart: !!ownerId && session.canStart(),
      elapsedMs: snapshot.elapsedMs, remainingMs: Math.max(0, MAX_RECORDING_MS - snapshot.elapsedMs), warning: snapshot.warning,
      loaded: snapshot.loaded, saving: snapshot.saving, storageError: snapshot.storageError, notice: snapshot.notice,
      quiet: quiet && snapshot.capture === 'recording', silentClips: snapshot.silent,
      voiceLevel: snapshot.capture === 'recording' ? normalizeMeteringLevel(recorderState.metering) : 0 } satisfies SpeechDraftState,
  };
}
function normalizeMeteringLevel(metering: number | undefined) {
  if (typeof metering !== 'number' || !Number.isFinite(metering)) return 0;
  return Math.min(1, Math.max(0, (metering + 52) / 40));
}
