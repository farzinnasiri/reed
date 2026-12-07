import { requireOptionalNativeModule } from 'expo';
import { Asset } from 'expo-asset';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { Directory, File } from 'expo-file-system';
import { createURL } from 'expo-linking';
import { AppState, Platform } from 'react-native';
import {
  WORKOUT_ACTIVITY_FACES,
  savedWorkoutActivityProps,
  workoutActivityStaleDate,
  type WorkoutActivityFace,
  type WorkoutActivityProps,
} from './workout-activity';

/**
 * One Live Activity for the live workout, reconciled from the session Reed already shows. Updates are
 * queued so a burst of session changes can't start two activities. Starting needs Reed in the
 * foreground (ActivityKit's rule); relaunching only adopts or updates an activity that already exists.
 */
const faceSources: Record<WorkoutActivityFace, number> = {
  ready: require('../../assets/live-activity/ready.png'),
  setComplete: require('../../assets/live-activity/setComplete.png'),
  focused: require('../../assets/live-activity/focused.png'),
  idle: require('../../assets/live-activity/idle.png'),
  happy: require('../../assets/live-activity/happy.png'),
  proud: require('../../assets/live-activity/proud.png'),
};
// Bump when the faces change so phones holding the old PNGs copy the new ones.
const FACES_VERSION = 'faces-v1';

let queue = Promise.resolve();
let signature = '';
let last: WorkoutActivityProps | null = null;
// After Finish the activity has ended on its "Workout saved" card. The session then disappears, and
// that must not clear the card; a new session replaces it.
let showingSaved = false;
let facesUri: Promise<string | null> | null = null;

export function isWorkoutActivitySupported() {
  return Platform.OS === 'ios'
    && Constants.executionEnvironment !== ExecutionEnvironment.StoreClient
    && !!requireOptionalNativeModule('ExpoWidgets');
}

/** The shared app-group folder holding Reed's faces, for `Image(uiImage:)` in the extension. */
export function workoutActivityFaces(): Promise<string | null> {
  if (!isWorkoutActivitySupported()) return Promise.resolve(null);
  facesUri ??= (async () => {
    const { widgetsDirectory } = await import('expo-widgets');
    if (!widgetsDirectory) return null;
    const folder = new Directory(widgetsDirectory, FACES_VERSION);
    folder.create({ intermediates: true, idempotent: true });
    for (const name of WORKOUT_ACTIVITY_FACES) {
      const target = new File(folder, `${name}.png`);
      if (target.exists) continue;
      const asset = await Asset.fromModule(faceSources[name]).downloadAsync();
      if (!asset.localUri) return null;
      await new File(asset.localUri).copy(target);
    }
    return folder.uri.replace(/\/$/, '');
  })().catch(error => {
    facesUri = null;
    console.warn('[live-activity] faces unavailable', error);
    return null;
  });
  return facesUri;
}

async function factory() {
  return (await import('./WorkoutActivity.native')).default;
}

/** Start, update or end the activity so it matches `props`. Null ends it at once. */
export function syncWorkoutActivity(props: WorkoutActivityProps | null): Promise<void> {
  if (!isWorkoutActivitySupported()) return Promise.resolve();
  queue = queue.catch(() => {}).then(async () => {
    const activities = await factory();
    if (!props && showingSaved) return;
    if (props && showingSaved) {
      for (const ended of activities.getInstances()) await ended.end('immediate');
      showingSaved = false;
      signature = '';
    }
    const [instance, ...duplicates] = activities.getInstances();
    for (const extra of duplicates) await extra.end('immediate');
    if (!props) {
      if (instance) await instance.end('immediate');
      signature = '';
      return;
    }
    last = props;
    const next = JSON.stringify(props);
    const staleDate = workoutActivityStaleDate(props);
    if (instance) {
      if (next !== signature) await instance.update(props, staleDate);
      signature = next;
      return;
    }
    if (AppState.currentState !== 'active') return;
    try {
      activities.start(props, createURL('/workout'), staleDate);
      signature = next;
    } catch (error) {
      // Live Activities are off for Reed in Settings, or the phone doesn't support them. The workout
      // and its rest alert carry on without one.
      signature = '';
      console.info('[live-activity] not started', String(error));
    }
  }).catch(error => console.warn('[live-activity] sync failed', error));
  return queue;
}

/** Finish: end on the "Workout saved" card, which stays on the Lock Screen for 15 minutes. */
export function endWorkoutActivity({ minutes, record = false }: { minutes: number; record?: boolean }): Promise<void> {
  if (!isWorkoutActivitySupported()) return Promise.resolve();
  queue = queue.catch(() => {}).then(async () => {
    const { after } = await import('expo-widgets');
    const saved = last ? savedWorkoutActivityProps(last, { minutes, record }) : null;
    for (const instance of (await factory()).getInstances()) {
      if (saved) await instance.end(after(new Date(Date.now() + 15 * 60_000)), saved);
      else await instance.end('immediate');
    }
    showingSaved = saved !== null;
    signature = '';
    last = null;
  }).catch(error => console.warn('[live-activity] end failed', error));
  return queue;
}
