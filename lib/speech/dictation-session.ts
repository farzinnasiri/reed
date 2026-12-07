import { deadline, withAbort } from './abort';
import type { LocalSpeechRecording } from './audio-recording';
import type { SpeechTranscriptionResponse } from './transcription-api';
import { MAX_PENDING_CLIPS, MAX_TRANSCRIPTION_JOBS, SPEECH_JOB_DEADLINE_MS, MAX_RECORDING_MS, RECORDING_FINAL_WARNING_MS, RECORDING_WARNING_MS } from './limits';

type CaptureState = 'idle' | 'starting' | 'recording' | 'finalizing';
export type ClipJob = {
  id: string; sequence: number; recording: LocalSpeechRecording;
  status: 'saving' | 'queued' | 'transcribing' | 'ready' | 'failed' | 'overflow' | 'delivered' | 'discarded';
  result?: SpeechTranscriptionResponse; error?: string; retryable?: boolean; overflowResolved?: boolean;
};
export type SpeechJournal = {
  version: 1; ownerId: string; destination: string; draftId: string; revision: number;
  text: string; source: 'typed' | 'voice'; clean?: boolean; nextSequence: number; receipts: string[]; jobs: ClipJob[];
};
export interface SpeechJournalStorage {
  load(): Promise<SpeechJournal | null>;
  save(journal: SpeechJournal): Promise<void>;
  retain(id: string, recording: LocalSpeechRecording): Promise<LocalSpeechRecording>;
  remove(recording: LocalSpeechRecording): Promise<void>;
}
type SessionState = {
  journal: SpeechJournal; loaded: boolean; saving: boolean; storageError: string | null;
  capture: CaptureState; elapsedMs: number; warning: 'gentle' | 'ending' | null; notice: string | null;
  blocked: boolean;
  /** Clips dropped because nothing was heard. Increments so editors can react to each one. */
  silent: number;
};
function appendSpeechText(current: string, transcript: string, separator = ' ') {
  return current.trim() ? `${current.trimEnd()}${separator}${transcript.trim()}` : transcript.trim();
}
export function newSpeechId() {
  // Local identity only, never used as an authorization credential.
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

/** Owns one destination draft. Audio capture and transport have independent lifetimes. */
export class DictationSession {
  private journal: SpeechJournal;
  private listeners = new Set<() => void>();
  private running = new Map<string, AbortController>();
  private active = false;
  private loaded = false;
  private loadTask?: Promise<void>;
  private writes = Promise.resolve();
  private saving = 0;
  private storageError: string | null = null;
  private capture: CaptureState = 'idle';
  private elapsedMs = 0;
  private warning: SessionState['warning'] = null;
  private notice: string | null = null;
  private silent = 0;
  private delivering = false;
  private cleaned = new Map<string, Promise<void>>();
  private snapshot!: SessionState;
  constructor(private config: {
    ownerId: string; destination: string; initialText: string; maxLength?: number; separator?: string;
    storage: SpeechJournalStorage;
    transcribe?: (job: ClipJob, signal: AbortSignal) => Promise<SpeechTranscriptionResponse>;
  }) {
    this.journal = { version: 1, ownerId: config.ownerId, destination: config.destination, draftId: newSpeechId(), revision: 0,
      text: config.initialText, source: 'typed', nextSequence: 0, receipts: [], jobs: [] };
    this.publish();
  }
  setTranscriber(transcribe: NonNullable<typeof this.config.transcribe>) { this.config.transcribe = transcribe; }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  getSnapshot = () => this.snapshot;
  private publish() {
    this.snapshot = { journal: this.journal, loaded: this.loaded, saving: this.saving > 0, storageError: this.storageError,
      capture: this.capture, elapsedMs: this.elapsedMs, warning: this.warning, notice: this.notice, silent: this.silent,
      blocked: !this.loaded || this.saving > 0 || !!this.storageError || this.capture !== 'idle'
        || this.journal.jobs.some(job => job.status !== 'delivered' && job.status !== 'discarded') };
    this.listeners.forEach(listener => listener());
  }
  async resume() {
    this.active = true;
    this.loadTask ??= this.load();
    await this.loadTask;
    if (this.active) { this.pump(); void this.deliver(); }
  }
  private async load() {
    try {
      const saved = await this.config.storage.load();
      if (saved) {
        if (saved.version !== 1 || saved.ownerId !== this.config.ownerId || saved.destination !== this.config.destination) throw new Error('Wrong destination');
        if (!saved.clean && (saved.text !== this.config.initialText || saved.jobs.some(job => job.status !== 'delivered' && job.status !== 'discarded'))) {
          this.notice = 'Recovered a draft on this device. Review it before sending or saving.';
        }
        this.journal = { ...saved, text: saved.clean ? this.config.initialText : saved.text, jobs: saved.jobs.map(job => ({ ...job, status: job.status === 'transcribing' ? 'queued' : job.status === 'saving' ? 'failed' : job.status,
          error: job.status === 'saving' ? 'Finalization was interrupted. Retry to recover this clip.' : job.error })) };
      }
      this.loaded = true;
      this.publish();
      // Resume cleanup only after the durable draft/receipt was loaded.
      void this.cleanupDurableAudio(this.journal);
    } catch {
      this.storageError = 'Could not open saved dictation. Your stored clips have not been changed.';
      this.publish();
    }
  }
  suspend() {
    this.active = false;
    for (const controller of this.running.values()) controller.abort();
    this.running.clear();
    this.journal = { ...this.journal, jobs: this.journal.jobs.map(job => job.status === 'transcribing' ? { ...job, status: 'queued' } : job) };
    // Unmount/sign-out is suspension, never discard.
    if (this.loaded) void this.persist();
    this.publish();
  }
  setCapture(capture: CaptureState) {
    this.capture = capture;
    if (capture === 'starting') { this.elapsedMs = 0; this.warning = null; this.notice = null; }
    this.publish();
  }
  setNotice(message: string | null) { this.notice = message; this.publish(); }
  /** Silence is not a failure: there is nothing to retry, so the clip leaves without an error. */
  markSilent() { this.silent++; this.publish(); }
  tick(elapsedMs: number) {
    this.elapsedMs = Math.max(this.elapsedMs, elapsedMs);
    // Threshold transitions are monotonic, so warnings announce once even after foreground jumps.
    const warning = this.elapsedMs >= RECORDING_FINAL_WARNING_MS ? 'ending' : this.elapsedMs >= RECORDING_WARNING_MS ? 'gentle' : null;
    this.warning = warning;
    this.publish();
    return this.elapsedMs >= MAX_RECORDING_MS;
  }
  canStart() {
    return this.active && this.loaded && this.capture === 'idle' && this.journal.jobs.filter(job => job.status !== 'delivered' && job.status !== 'discarded').length < MAX_PENDING_CLIPS;
  }
  changeText(text: string, source: 'typed' | 'voice' = 'typed') {
    if (!this.loaded || (text === this.journal.text && source === this.journal.source)) return;
    this.journal = { ...this.journal, clean: false, revision: this.journal.revision + 1, text, source };
    this.publish();
    void this.persist();
  }
  async addClip(id: string, recording: LocalSpeechRecording) {
    // Allocate order before any filesystem awaits. Capture can start again after finalization.
    if (this.journal.jobs.some(job => job.id === id)) return;
    const job: ClipJob = { id, sequence: this.journal.nextSequence, recording: { ...recording }, status: 'saving' };
    this.journal = { ...this.journal, nextSequence: job.sequence + 1, jobs: [...this.journal.jobs, job] };
    this.publish();
    try {
      const retained = await this.config.storage.retain(id, recording);
      this.updateJob(id, { recording: retained, status: 'queued' });
      const saved = await this.persist();
      if (saved) this.pump();
    } catch {
      this.updateJob(id, { status: 'failed', error: 'Could not save this clip on the device. Keep this screen open and retry.', retryable: true });
      this.storageError = 'The clip is still in temporary storage. Device recovery is unavailable until saving succeeds.';
      this.publish();
    }
  }
  private updateJob(id: string, update: Partial<ClipJob>) {
    this.journal = { ...this.journal, jobs: this.journal.jobs.map(job => job.id === id ? { ...job, ...update } : job) };
    this.publish();
  }
  private pump() {
    if (!this.active || !this.loaded || this.storageError) return;
    for (const job of this.journal.jobs) {
      if (this.running.size >= MAX_TRANSCRIPTION_JOBS) break;
      if (job.status !== 'queued' || this.running.has(job.id)) continue;
      const controller = new AbortController();
      this.running.set(job.id, controller);
      this.updateJob(job.id, { status: 'transcribing', error: undefined });
      void this.run(job, controller);
    }
  }
  private async run(job: ClipJob, controller: AbortController) {
    const bounded = deadline(controller.signal, SPEECH_JOB_DEADLINE_MS);
    try {
      const result = await withAbort(this.config.transcribe!(job, bounded.signal), bounded.signal);
      if (!this.active || controller.signal.aborted || this.running.get(job.id) !== controller) return;
      this.updateJob(job.id, { result, status: 'ready' });
      await this.persist();
      await this.deliver();
    } catch (error) {
      if (!this.active || controller.signal.aborted || this.running.get(job.id) !== controller) return;
      if (error && typeof error === 'object' && 'code' in error && error.code === 'empty_transcript') {
        this.markSilent();
        await this.discard(job.id);
        return;
      }
      // Only authored copy reaches the editor, never an arbitrary platform exception message.
      const authored = error && typeof error === 'object' && 'userMessage' in error && typeof error.userMessage === 'string' ? error.userMessage : null;
      this.updateJob(job.id, { status: 'failed', error: authored ?? 'Could not transcribe this clip. Retry or discard it.',
        retryable: bounded.signal.aborted || !!(error && typeof error === 'object' && 'retryable' in error && error.retryable) });
      await this.persist();
    } finally {
      bounded.dispose();
      if (this.running.get(job.id) === controller) this.running.delete(job.id);
      this.pump();
    }
  }
  private async deliver() {
    if (this.delivering || !this.active || this.storageError) return;
    this.delivering = true;
    try {
      for (const candidate of this.journal.jobs) {
        const job = this.journal.jobs.find(current => current.id === candidate.id)!;
        if (job.status === 'delivered' || job.status === 'discarded') continue;
        if (job.status !== 'ready' || !job.result) break;
        if (this.journal.receipts.includes(job.id)) { this.updateJob(job.id, { status: 'delivered' }); continue; }
        const text = appendSpeechText(this.journal.text, job.result.text, this.config.separator);
        const rawLength = appendSpeechText(this.journal.text, job.result.rawText ?? job.result.text, this.config.separator).length;
        if (this.config.maxLength !== undefined && (text.length > this.config.maxLength || (!job.overflowResolved && rawLength > this.config.maxLength))) {
          this.updateJob(job.id, { status: 'overflow', error: 'This transcript will not fit. The full text is kept below.' });
          await this.persist();
          break;
        }
        // Text and insertion receipt share one durable journal write. Manual edits always use current text.
        this.journal = { ...this.journal, clean: false, text, source: 'voice', revision: this.journal.revision + 1,
          receipts: [...this.journal.receipts, job.id], jobs: this.journal.jobs.map(current => current.id === job.id ? { ...current, status: 'delivered' } : current) };
        this.publish();
        if (!await this.persist()) break;
        await this.cleanupDurableAudio(this.journal);
      }
    } finally {
      this.delivering = false;
      const first = this.journal.jobs.find(job => job.status !== 'delivered' && job.status !== 'discarded');
      if (this.active && !this.storageError && first?.status === 'ready') void this.deliver();
    }
  }
  async retry(id?: string) {
    const job = this.journal.jobs.find(job => id ? job.id === id : job.status === 'failed');
    if (!this.active || !job || job.status !== 'failed') return;
    try {
      const recording = await this.config.storage.retain(job.id, job.recording);
      this.updateJob(job.id, { recording, status: job.result ? 'ready' : 'queued', error: undefined });
      if (await this.persist()) { this.pump(); await this.deliver(); }
    } catch { this.setNotice('Could not save this clip yet. Your audio has been kept.'); }
  }
  async retryStorage() {
    if (!this.loaded) { this.loadTask = this.load(); await this.loadTask; }
    if (this.loaded && await this.persist()) {
      await this.cleanupDurableAudio(this.journal);
      this.pump(); await this.deliver();
    }
  }
  async discard(id: string) {
    const job = this.journal.jobs.find(job => job.id === id);
    if (!job || job.status === 'delivered' || job.status === 'discarded') return;
    this.running.get(id)?.abort(); this.running.delete(id);
    this.updateJob(id, { status: 'discarded', result: undefined, error: undefined });
    if (await this.persist()) await this.cleanupDurableAudio(this.journal);
    await this.deliver(); this.pump();
  }
  async resolveOverflow(id: string, text: string) {
    const job = this.journal.jobs.find(job => job.id === id);
    if (!job?.result || job.status !== 'overflow' || !text.trim()) return;
    const combined = appendSpeechText(this.journal.text, text, this.config.separator);
    if (this.config.maxLength !== undefined && combined.length > this.config.maxLength) return;
    this.updateJob(id, { status: 'ready', result: { ...job.result, text }, overflowResolved: true, error: undefined });
    await this.deliver();
  }
  /** Called only after Send/Save accepted this resolved draft. */
  async reset() {
    if (!this.loaded || this.storageError || this.capture !== 'idle' || this.journal.jobs.some(job => job.status !== 'delivered' && job.status !== 'discarded')) return false;
    this.journal = { ...this.journal, draftId: newSpeechId(), revision: this.journal.revision + 1, text: '', source: 'typed', clean: true, jobs: [], receipts: [], nextSequence: 0 };
    this.notice = null; this.publish();
    return this.persist();
  }
  private async cleanupDurableAudio(journal: SpeechJournal) {
    await Promise.all(journal.jobs.filter(job => job.status === 'delivered' || job.status === 'discarded').map(job => {
      let cleanup = this.cleaned.get(job.id);
      if (!cleanup) {
        cleanup = this.config.storage.remove(job.recording).catch(() => { this.cleaned.delete(job.id); });
        this.cleaned.set(job.id, cleanup);
      }
      return cleanup;
    }));
  }
  private persist(): Promise<boolean> {
    const journal = this.journal;
    this.saving++; this.publish();
    const task = this.writes.then(async () => {
      try { await this.config.storage.save(journal); this.storageError = null; void this.cleanupDurableAudio(journal); return true; }
      catch { this.storageError = 'Could not save dictation on this device. Your clips are kept here. Retry saving before leaving.'; return false; }
      finally { this.saving--; this.publish(); }
    });
    this.writes = task.then(() => undefined);
    return task;
  }
}
