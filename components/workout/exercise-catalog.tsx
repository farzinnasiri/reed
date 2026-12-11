import AsyncStorage from '@react-native-async-storage/async-storage';
import { useConvex, useConvexAuth, useMutation, useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { ownExerciseRow, type OwnExercise } from '@/domains/workout/own-exercises';
import { pickerExercise } from '@/domains/workout/picker-exercise';
import type { OwnExerciseOp } from './workout-outbox';
import type { CatalogItem } from './workout-surface.types';

type PickerState = FunctionReturnType<typeof api.exerciseCatalog.getPickerState>;
type SharedList = { at: number; exercises: CatalogItem[] };

type ExerciseCatalog = {
  /** Everything to choose from; undefined until this phone has the list. */
  exercises: CatalogItem[] | undefined;
  favoriteIds: ReadonlySet<Id<'exerciseCatalog'>>;
  own: CatalogItem[];
  recents: CatalogItem[];
  toggleFavorite: (exerciseCatalogId: Id<'exerciseCatalog'>) => Promise<unknown>;
};

// Raise the number when the shape of an exercise changes: an old copy would be read as the new one.
const SHARED_KEY = 'reed.exercises.v1';
const REFRESH_MS = 24 * 60 * 60 * 1000;
const NO_STATE: PickerState = { favoriteIds: [], own: [], recentIds: [] };

const Context = createContext<ExerciseCatalog | null>(null);

/** The exercises to choose from, kept on the phone so choosing one needs no signal. */
export function ExerciseCatalogProvider({ children, ownExerciseOps, profileId }: {
  children: ReactNode;
  ownExerciseOps: OwnExerciseOp[];
  profileId: string;
}) {
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const ownKey = `reed.exercises.own.v1.${profileId}`;
  // Undefined until the phone's copy has been read; null when it has none.
  const [shared, setShared] = useState<SharedList | null>();
  const [remembered, setRemembered] = useState<PickerState>(NO_STATE);
  const live = useQuery(api.exerciseCatalog.getPickerState, {});
  const state = live ?? remembered;

  useEffect(() => {
    void read<SharedList>(SHARED_KEY).then(setShared);
    void read<PickerState>(ownKey).then(stored => { if (stored) setRemembered(stored); });
  }, [ownKey]);
  useEffect(() => { if (live) write(ownKey, live); }, [live, ownKey]);

  useEffect(() => {
    if (shared === undefined || !isAuthenticated || (shared && Date.now() - shared.at < REFRESH_MS)) return;
    let isCurrent = true;
    convex.query(api.exerciseCatalog.listForPicker, {}).then(exercises => {
      if (!isCurrent) return;
      const list = { at: Date.now(), exercises };
      setShared(list);
      write(SHARED_KEY, list);
    }).catch(() => { /* The next start tries again. */ });
    return () => { isCurrent = false; };
  }, [convex, isAuthenticated, shared]);

  const toggle = useMutation(api.exerciseCatalog.toggleFavorite).withOptimisticUpdate((store, { exerciseCatalogId }) => {
    const current = store.getQuery(api.exerciseCatalog.getPickerState, {});
    if (!current) return;
    const { favoriteIds } = current;
    store.setQuery(api.exerciseCatalog.getPickerState, {}, {
      ...current,
      favoriteIds: favoriteIds.includes(exerciseCatalogId) ? favoriteIds.filter(id => id !== exerciseCatalogId) : [...favoriteIds, exerciseCatalogId],
    });
  });
  const toggleFavorite = useCallback((exerciseCatalogId: Id<'exerciseCatalog'>) => toggle({ exerciseCatalogId }), [toggle]);

  const own = useMemo(() => withOwnExerciseOps(state.own, ownExerciseOps), [ownExerciseOps, state.own]);
  const exercises = useMemo(() => shared ? [...own, ...shared.exercises] : undefined, [own, shared]);
  const catalog = useMemo<ExerciseCatalog>(() => {
    const byId = new Map(exercises?.map(exercise => [exercise._id, exercise]));
    return {
      exercises,
      favoriteIds: new Set(state.favoriteIds),
      own,
      recents: state.recentIds.flatMap(id => byId.get(id) ?? []),
      toggleFavorite,
    };
  }, [exercises, own, state, toggleFavorite]);
  return <Context.Provider value={catalog}>{children}</Context.Provider>;
}

export function useExerciseCatalog() {
  const value = useContext(Context);
  if (!value) throw new Error('The exercise catalog requires the authenticated app shell.');
  return value;
}

/** Until it has a row, it goes by the id the phone gave it; `addExercises` takes either. */
export function ownCatalogItem(own: OwnExercise, id = own.exerciseId as Id<'exerciseCatalog'>): CatalogItem | null {
  const exercise = pickerExercise({ ...ownExerciseRow(own), ownerId: 'me' as Id<'profiles'> }, null);
  return exercise && { ...exercise, _id: id };
}

/** The person's own exercises with the changes the backend does not have yet. */
function withOwnExerciseOps(own: CatalogItem[], ops: OwnExerciseOp[]) {
  const byExerciseId = new Map(own.map(exercise => [exercise.exerciseId, exercise]));
  for (const { args, name } of ops) {
    if (name === 'deleteOwnExercise') byExerciseId.delete(args.exerciseId);
    else {
      const exercise = ownCatalogItem(args, byExerciseId.get(args.exerciseId)?._id);
      if (exercise) byExerciseId.set(args.exerciseId, exercise);
    }
  }
  return [...byExerciseId.values()].sort((left, right) => left.name.localeCompare(right.name));
}

async function read<Value>(key: string): Promise<Value | null> {
  try {
    const value = await AsyncStorage.getItem(key);
    return value ? JSON.parse(value) as Value : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown) {
  void AsyncStorage.setItem(key, JSON.stringify(value)).catch(() => { /* It stays for this run. */ });
}
