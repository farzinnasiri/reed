import type { LiveWorkout } from '@/domains/workout/live-workout';
import { applyWorkoutOp, type WorkoutOp } from '@/domains/workout/live-workout-ops';

/** A change waiting to reach the backend: when it was made and its place in line, so it counts once. */
export type PendingOp = { op: WorkoutOp; sync: { at: number; deviceId: string; seq: number } };

export type OwnExerciseOp = Extract<WorkoutOp, { name: 'deleteOwnExercise' | 'saveOwnExercise' }>;

type Server = { synced: Record<string, number>; workout: LiveWorkout | null };
type Stored = { pending: PendingOp[]; workout: LiveWorkout | null };

export type OutboxState = {
  /** A finished workout is still on its way. */
  finishing: boolean;
  /** When the oldest unsynced change was made, or null when everything is saved. */
  oldestAt: number | null;
  /** Changes to the person's own exercises the backend does not have yet. */
  ownExerciseOps: OwnExerciseOp[];
  /** The running workout with every change in it; undefined until anything is known. */
  workout: LiveWorkout | null | undefined;
};

type OutboxOptions = {
  deviceId: string;
  /** The backend refused this change: sending it again would not help. */
  isRefused: (error: unknown) => boolean;
  /** A change was dropped. */
  onLost: (op: WorkoutOp) => void;
  now?: () => number;
  pause?: (ms: number) => Promise<void>;
  send: (pending: PendingOp) => Promise<unknown>;
  storage: { read: () => Promise<string | null>; write: (value: string) => Promise<void> };
};

const NONE: OwnExerciseOp[] = [];
const RETRY_MS = [1_000, 2_000, 5_000, 10_000, 30_000, 60_000, 60_000, 60_000];

/**
 * Logging never waits for the network. A change shows at once, is kept on the phone, and goes to the
 * backend in order when there is a connection. The screen is always the backend's last word plus the
 * changes it does not have yet, so nothing here needs to be merged.
 */
export class WorkoutOutbox {
  private attempts = 0;
  private isOpen = false;
  private listeners = new Set<() => void>();
  private loaded = false;
  private pending: PendingOp[] = [];
  private saving = false;
  private sending = false;
  /** Accepted by the backend, waiting for its copy of the workout to include them. */
  private sent = new Set<string>();
  private seq = 0;
  private server: LiveWorkout | null | undefined;
  private state: OutboxState = { finishing: false, oldestAt: null, ownExerciseOps: NONE, workout: undefined };
  private synced: Record<string, number> = {};
  private unsaved = false;

  constructor(private readonly options: OutboxOptions) {}

  getState = () => this.state;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /** What this phone knew when Reed last closed. */
  async load() {
    const stored = await this.options.storage.read().then(value => value ? JSON.parse(value) as Stored : null).catch(() => null);
    if (stored) {
      this.pending = [...stored.pending.filter(this.isUnsynced), ...this.pending];
      if (this.server === undefined) this.server = stored.workout;
    }
    this.loaded = true;
    this.changed();
    void this.pump();
  }

  /** The backend's copy changed. */
  receive({ synced, workout }: Server) {
    this.server = workout;
    this.synced = synced;
    this.pending = this.pending.filter(this.isUnsynced);
    this.changed();
  }

  /** Whether changes may be sent: there is someone signed in. The connection itself waits on its own. */
  setOpen(open: boolean) {
    this.isOpen = open;
    if (open) void this.pump();
  }

  /** Makes a change. Returns the workout after it; throws when the values make no sense. */
  dispatch(op: WorkoutOp): LiveWorkout | null {
    const at = this.now();
    const before = this.state.workout ?? null;
    const workout = applyWorkoutOp(before, op, at);
    // Nothing to change (a second tap landing late), so nothing to send.
    if (workout === before && !isOwnExerciseOp(op)) return workout;
    this.pending = [...this.pending, { op, sync: { at, deviceId: this.options.deviceId, seq: (this.seq += 1) } }];
    this.changed();
    void this.pump();
    return workout;
  }

  private now() {
    return this.options.now?.() ?? Date.now();
  }

  private isUnsynced = ({ sync }: PendingOp) => (this.synced[sync.deviceId] ?? 0) < sync.seq;

  private changed() {
    let workout = this.server;
    for (const { op, sync } of this.pending) {
      // The workout under a change can move (Reed swaps an exercise); one that no longer fits is the backend's to refuse.
      try { workout = applyWorkoutOp(workout ?? null, op, sync.at); } catch { /* left out */ }
    }
    const ownExerciseOps = this.pending.map(({ op }) => op).filter(isOwnExerciseOp);
    this.state = {
      finishing: this.pending.some(({ op }) => op.name === 'finishSession'),
      oldestAt: this.pending[0]?.sync.at ?? null,
      ownExerciseOps: ownExerciseOps.length > 0 ? ownExerciseOps : NONE,
      workout,
    };
    for (const listener of this.listeners) listener();
    void this.save();
  }

  private async save() {
    this.unsaved = true;
    if (this.saving || !this.loaded) return;
    this.saving = true;
    while (this.unsaved) {
      this.unsaved = false;
      const stored: Stored = { pending: this.pending, workout: this.server ?? null };
      await this.options.storage.write(JSON.stringify(stored)).catch(() => {});
    }
    this.saving = false;
  }

  private async pump() {
    if (this.sending || !this.loaded) return;
    this.sending = true;
    for (;;) {
      const next = this.isOpen ? this.pending.find(pending => !this.sent.has(key(pending))) : undefined;
      if (!next) break;
      try {
        await this.options.send(next);
        this.sent.add(key(next));
        this.attempts = 0;
      } catch (error) {
        if (this.options.isRefused(error) || this.attempts >= RETRY_MS.length) {
          this.attempts = 0;
          this.pending = this.pending.filter(pending => pending !== next);
          this.changed();
          this.options.onLost(next.op);
        } else {
          await (this.options.pause ?? wait)(RETRY_MS[this.attempts++]);
        }
      }
    }
    this.sending = false;
  }
}

function isOwnExerciseOp(op: WorkoutOp): op is OwnExerciseOp {
  return op.name === 'saveOwnExercise' || op.name === 'deleteOwnExercise';
}

const key = ({ sync }: PendingOp) => `${sync.deviceId}:${sync.seq}`;

function wait(ms: number) {
  return new Promise<void>(resolve => { setTimeout(resolve, ms); });
}

let lastId = 0;
/** An id for something this phone makes before the backend knows it. */
export function newLocalId() {
  lastId += 1;
  return `local-${Date.now().toString(36)}-${lastId}-${Math.random().toString(36).slice(2, 10)}`;
}
