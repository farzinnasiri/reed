import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Id } from '@/convex/_generated/dataModel';
import { COMMON_EXERCISE_IDS } from '@/domains/workout/common-exercises';
import { exerciseFilterOptions, searchExercises } from '@/domains/workout/exercise-search';
import { useExerciseCatalog } from './exercise-catalog';

export type AddExerciseFilterSectionKey = 'muscles' | 'equipment';

const SEARCH_DEBOUNCE_MS = 120;
const SUGGESTED = 16;

export function useAddExerciseSearchSession(isOpen: boolean) {
  const { exercises, favoriteIds, own, recents } = useExerciseCatalog();
  const [searchText, setSearchText] = useState('');
  const [debouncedSearchText, setDebouncedSearchText] = useState('');
  const [selectedFocusAreas, setSelectedFocusAreas] = useState<string[]>([]);
  const [selectedTargetAreas, setSelectedTargetAreas] = useState<string[]>([]);
  const [selectedEquipment, setSelectedEquipment] = useState<string[]>([]);
  const [selectedExerciseIds, setSelectedExerciseIds] = useState<Id<'exerciseCatalog'>[]>([]);
  const [muscleSearchText, setMuscleSearchText] = useState('');
  const [equipmentSearchText, setEquipmentSearchText] = useState('');
  const [activeFilterSection, setActiveFilterSection] = useState<AddExerciseFilterSectionKey>('muscles');
  const activeFilterCount = selectedFocusAreas.length + selectedTargetAreas.length + selectedEquipment.length;
  const hasSearchContext = debouncedSearchText.length > 0 || activeFilterCount > 0;

  useEffect(() => {
    if (!isOpen) return;
    const timeout = setTimeout(() => setDebouncedSearchText(searchText.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timeout);
  }, [isOpen, searchText]);

  const results = useMemo(
    () => isOpen && hasSearchContext
      ? searchExercises(exercises ?? [], { equipment: selectedEquipment, focusAreas: selectedFocusAreas, query: debouncedSearchText, targetAreas: selectedTargetAreas })
      : [],
    [debouncedSearchText, exercises, hasSearchContext, isOpen, selectedEquipment, selectedFocusAreas, selectedTargetAreas],
  );
  const options = useMemo(() => exerciseFilterOptions(isOpen ? exercises ?? [] : []), [exercises, isOpen]);
  const favorites = useMemo(() => exercises?.filter(exercise => favoriteIds.has(exercise._id)) ?? [], [exercises, favoriteIds]);
  const selectedExerciseIdsSet = useMemo(() => new Set(selectedExerciseIds), [selectedExerciseIds]);

  const toggleSelectedExercise = useCallback((exerciseCatalogId: Id<'exerciseCatalog'>) => {
    setSelectedExerciseIds(current =>
      current.includes(exerciseCatalogId)
        ? current.filter(id => id !== exerciseCatalogId)
        : [...current, exerciseCatalogId],
    );
  }, []);

  const resetSearchSession = useCallback(() => {
    setSearchText('');
    setDebouncedSearchText('');
    setSelectedFocusAreas([]);
    setSelectedTargetAreas([]);
    setSelectedEquipment([]);
    setSelectedExerciseIds([]);
    setMuscleSearchText('');
    setEquipmentSearchText('');
    setActiveFilterSection('muscles');
  }, []);

  return {
    activeFilterCount,
    activeFilterSection,
    equipmentSearchText,
    favoriteIds,
    favorites,
    hasSearchContext,
    isReady: exercises !== undefined,
    muscleSearchText,
    options,
    own,
    recents,
    resetSearchSession,
    results,
    searchedText: debouncedSearchText,
    searchText,
    // In the order they were chosen.
    selectedExercises: selectedExerciseIds.flatMap(id => exercises?.find(exercise => exercise._id === id) ?? []),
    selectedEquipment,
    selectedExerciseIdsSet,
    selectedFocusAreas,
    selectedTargetAreas,
    setActiveFilterSection,
    setEquipmentSearchText,
    setMuscleSearchText,
    setSearchText,
    setSelectedEquipment,
    setSelectedFocusAreas,
    setSelectedTargetAreas,
    // With nothing starred or used yet, the list starts somewhere.
    suggested: favorites.length === 0 && recents.length === 0 && own.length === 0 ? exercises?.filter(exercise => COMMON_EXERCISE_IDS.has(exercise.exerciseId)).slice(0, SUGGESTED) ?? [] : [],
    toggleSelectedExercise,
  };
}
