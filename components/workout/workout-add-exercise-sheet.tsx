import Ionicons from '@expo/vector-icons/Ionicons';
import { BottomSheetFlatList, BottomSheetScrollView } from '@gorhom/bottom-sheet';
import { memo, useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { Id } from '@/convex/_generated/dataModel';
import { bareInputStyle, blurActiveElementOnWeb } from '@/components/ui/focus';
import { ReedButton } from '@/components/ui/reed-button';
import { ReedIconButton } from '@/components/ui/reed-icon-button';
import { ReedSheet } from '@/components/ui/reed-sheet';
import { ReedSheetCloseButton, ReedSheetHeader, useSheetFooterInset } from '@/components/ui/reed-sheet-header';
import { ReedSheetTextInput } from '@/components/ui/reed-sheet-input';
import { ReedText } from '@/components/ui/reed-text';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { getTapScaleStyle } from '@/design/motion';
import { useReedTheme } from '@/design/provider';
import * as haptics from '@/design/haptics';
import { exerciseTargetAreaLabels } from '@/domains/workout/exercise-focus';
import { readOwnExercise, type OwnExercise } from '@/domains/workout/own-exercises';
import { ownCatalogItem, useExerciseCatalog } from './exercise-catalog';
import { OwnExerciseForm } from './own-exercise-form';
import { newLocalId } from './workout-outbox';
import { useWorkoutSessionRuntime } from './workout-session-runtime';
import { styles } from './workout-add-exercise-sheet.styles';
import { ExerciseImage } from './exercise-image';
import type { CatalogItem, FilterOption } from './workout-surface.types';
import { useAddExerciseSearchSession, type AddExerciseFilterSectionKey } from './use-add-exercise-search-session';

// One height for browsing and for filters, so opening the filters never resizes the sheet.
const SHEET_FRACTION = 0.9;
const NOT_READY = 'The exercise list loads once you have signal. After that it stays on this phone.';

const LISTS = {
  favorites: { empty: 'Star exercises you repeat and they will appear here.', label: 'Favorites' },
  recents: { empty: 'Exercises you log will appear here.', label: 'Recents' },
  own: { empty: 'Missing an exercise? Make your own.', label: 'Yours' },
};
type ListTab = keyof typeof LISTS;
const LIST_TABS = (Object.keys(LISTS) as ListTab[]).map(value => ({ label: LISTS[value].label, value }));

type AddExerciseSheetProps = {
  isOpen: boolean;
  onAdd: (exercises: CatalogItem[]) => void;
  onClose: () => void;
};

export function AddExerciseSheet({
  isOpen,
  onAdd,
  onClose,
}: AddExerciseSheetProps) {
  const { theme } = useReedTheme();
  const footerInset = useSheetFooterInset();
  const {
    activeFilterCount,
    activeFilterSection,
    equipmentSearchText,
    favoriteIds,
    favorites,
    hasSearchContext,
    isReady,
    muscleSearchText,
    options,
    own,
    recents,
    resetSearchSession,
    results,
    searchedText,
    searchText,
    selectedEquipment,
    selectedExercises,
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
    suggested,
    toggleSelectedExercise,
  } = useAddExerciseSearchSession(isOpen);
  const [isFilterSheetOpen, setIsFilterSheetOpen] = useState(false);
  const [draftFocusAreas, setDraftFocusAreas] = useState<string[]>([]);
  const [draftTargetAreas, setDraftTargetAreas] = useState<string[]>([]);
  const [draftEquipment, setDraftEquipment] = useState<string[]>([]);
  const [expandedBodyAreas, setExpandedBodyAreas] = useState<string[]>([]);
  const [exerciseListTab, setExerciseListTab] = useState<ListTab>('favorites');
  const [ownForm, setOwnForm] = useState<{ exercise: OwnExercise; isNew: boolean } | null>(null);
  const { toggleFavorite } = useExerciseCatalog();
  const { dispatch } = useWorkoutSessionRuntime();
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (wasOpen !== isOpen) {
    setWasOpen(isOpen);
    if (!isOpen) { setExerciseListTab('favorites'); setIsFilterSheetOpen(false); setOwnForm(null); }
  }
  const draftFilterCount = draftFocusAreas.length + draftTargetAreas.length + draftEquipment.length;
  const draftFilterSectionOptions = useMemo(
    () => [
      {
        label: draftFocusAreas.length + draftTargetAreas.length > 0
          ? `Body (${draftFocusAreas.length + draftTargetAreas.length})`
          : 'Body',
        value: 'muscles' as const,
      },
      {
        label: draftEquipment.length > 0 ? `Equipment (${draftEquipment.length})` : 'Equipment',
        value: 'equipment' as const,
      },
    ],
    [draftEquipment.length, draftFocusAreas.length, draftTargetAreas.length],
  );
  const equipmentOptions = useMemo(
    () => options.equipment.map(value => ({ label: value, value })),
    [options],
  );
  const filteredEquipmentOptions = useMemo(
    () => filterOptions(equipmentOptions, equipmentSearchText),
    [equipmentOptions, equipmentSearchText],
  );
  // Everything the sheet held is dropped when it closes, however it closed.
  function handleDismiss() {
    setDraftFocusAreas([]);
    setDraftTargetAreas([]);
    setDraftEquipment([]);
    setExpandedBodyAreas([]);
    resetSearchSession();
    onClose();
  }

  const handleAddOne = useCallback((exercise: CatalogItem) => onAdd([exercise]), [onAdd]);

  const handleToggleFavorite = useCallback((exerciseCatalogId: Id<'exerciseCatalog'>) => {
    haptics.selection();
    void toggleFavorite(exerciseCatalogId).catch(() => haptics.warning());
  }, [toggleFavorite]);

  const handleEditOwn = useCallback((exercise: CatalogItem) => {
    blurActiveElementOnWeb();
    setOwnForm({ exercise: readOwnExercise(exercise), isNew: false });
  }, []);

  function openNewExercise(name: string) {
    blurActiveElementOnWeb();
    setOwnForm({ exercise: { exerciseId: `own-${newLocalId()}`, kind: 'weight', muscle: null, name }, isNew: true });
  }

  function closeOwnForm() {
    blurActiveElementOnWeb();
    setOwnForm(null);
  }

  function saveOwn(exercise: OwnExercise) {
    const isNew = ownForm?.isNew;
    dispatch({ name: 'saveOwnExercise', args: exercise });
    haptics.saved();
    setOwnForm(null);
    const item = isNew ? ownCatalogItem(exercise) : null;
    if (item) onAdd([item]);
  }

  function deleteOwn(exerciseId: string) {
    dispatch({ name: 'deleteOwnExercise', args: { exerciseId } });
    haptics.saved();
    setOwnForm(null);
  }

  function openFilterSheet() {
    blurActiveElementOnWeb();
    setDraftFocusAreas(selectedFocusAreas);
    setDraftTargetAreas(selectedTargetAreas);
    setDraftEquipment(selectedEquipment);
    setExpandedBodyAreas(getExpandedBodyAreas(selectedFocusAreas, selectedTargetAreas, options.targetAreas));
    setMuscleSearchText('');
    setEquipmentSearchText('');
    setIsFilterSheetOpen(true);
  }

  function closeFilterSheet() {
    blurActiveElementOnWeb();
    setIsFilterSheetOpen(false);
  }

  function applyFilters() {
    blurActiveElementOnWeb();
    setSelectedFocusAreas(draftFocusAreas);
    setSelectedTargetAreas(draftTargetAreas);
    setSelectedEquipment(draftEquipment);
    setIsFilterSheetOpen(false);
  }

  const gutter = theme.spacing.gutter;
  const filterSummary = buildFilterSummary({
    focusOptions: options.focusAreas,
    selectedEquipment,
    selectedFocusAreas,
    selectedTargetAreas,
    targetOptions: options.targetAreas,
  });
  const row = { favoriteIds, onAdd: handleAddOne, onEditOwn: handleEditOwn, onToggleFavorite: handleToggleFavorite, onToggleSelected: toggleSelectedExercise, selectedExerciseIds: selectedExerciseIdsSet };
  const list = LISTS[exerciseListTab];
  const onBack = ownForm ? closeOwnForm : isFilterSheetOpen ? closeFilterSheet : undefined;

  return (
    <ReedSheet heightFraction={SHEET_FRACTION} onBack={onBack} onDismiss={handleDismiss} open={isOpen}>
      <View style={styles.sheet}>
        {ownForm ? (
          <OwnExerciseForm
            initial={ownForm.exercise}
            isNew={ownForm.isNew}
            key={ownForm.exercise.exerciseId}
            onBack={closeOwnForm}
            onDelete={() => deleteOwn(ownForm.exercise.exerciseId)}
            onSave={saveOwn}
          />
        ) : isFilterSheetOpen ? (
          <>
            <ReedSheetHeader
              inset
              leading={(
                <ReedIconButton accessibilityLabel="Back to exercises" onPress={closeFilterSheet} variant="ghost">
                  <Ionicons color={String(theme.colors.inkSecondary)} name="chevron-back" size={22} />
                </ReedIconButton>
              )}
              title="Filters"
              titleVariant="headline"
            />

            <View style={{ paddingHorizontal: gutter }}>
              <SegmentedControl<AddExerciseFilterSectionKey>
                compact
                onChange={setActiveFilterSection}
                options={draftFilterSectionOptions}
                value={activeFilterSection}
              />
            </View>

            <BottomSheetScrollView
              contentContainerStyle={{ paddingBottom: theme.spacing.md, paddingHorizontal: gutter, paddingTop: theme.spacing.xs }}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              style={styles.scroll}
            >
              {activeFilterSection === 'muscles' ? (
                <BodyAreaTreeSection
                  focusOptions={options.focusAreas}
                  onClear={() => {
                    setDraftFocusAreas([]);
                    setDraftTargetAreas([]);
                  }}
                  onToggleExpanded={value => toggleFilterValue(value, setExpandedBodyAreas)}
                  onToggleFocus={value => toggleDraftFocusArea(value, setDraftFocusAreas, setDraftTargetAreas, options.targetAreas)}
                  onToggleTarget={value => toggleDraftTargetArea(value, setDraftFocusAreas, setDraftTargetAreas, options.targetAreas)}
                  onSearchChange={setMuscleSearchText}
                  expandedFocusAreas={expandedBodyAreas}
                  searchText={muscleSearchText}
                  selectedFocusAreas={draftFocusAreas}
                  selectedTargetAreas={draftTargetAreas}
                  targetOptions={options.targetAreas}
                />
              ) : null}

              {activeFilterSection === 'equipment' ? (
                <FilterSection
                  emptyLabel="No equipment found."
                  onClear={() => setDraftEquipment([])}
                  onSearchChange={setEquipmentSearchText}
                  onToggle={value => toggleFilterValue(value, setDraftEquipment)}
                  options={filteredEquipmentOptions}
                  searchText={equipmentSearchText}
                  selectedCount={draftEquipment.length}
                  subtitle="Pick one or more equipment options."
                  title="Equipment"
                  valueIsSelected={value => draftEquipment.includes(value)}
                />
              ) : null}
            </BottomSheetScrollView>

            <View style={[styles.footer, { paddingBottom: footerInset, paddingHorizontal: gutter }]}>
              <ReedText numberOfLines={2} tone="muted" variant="caption">
                {buildFilterSummary({
                  focusOptions: options.focusAreas,
                  selectedEquipment: draftEquipment,
                  selectedFocusAreas: draftFocusAreas,
                  selectedTargetAreas: draftTargetAreas,
                  targetOptions: options.targetAreas,
                })}
              </ReedText>
              <View style={styles.footerActions}>
                <ReedButton
                  disabled={draftFilterCount === 0}
                  label="Reset"
                  onPress={() => {
                    blurActiveElementOnWeb();
                    setDraftFocusAreas([]);
                    setDraftTargetAreas([]);
                    setDraftEquipment([]);
                    setExpandedBodyAreas([]);
                    setMuscleSearchText('');
                    setEquipmentSearchText('');
                  }}
                  variant="quiet"
                />
                <View style={styles.footerPrimary}><ReedButton label="Apply" onPress={applyFilters} /></View>
              </View>
            </View>
          </>
        ) : (
          <>
            <ReedSheetHeader
              inset
              title="Add exercise"
              trailing={(
                <>
                  {selectedExercises.length > 0 ? (
                    <ReedButton
                      label={`Add ${selectedExercises.length}`}
                      onPress={() => onAdd(selectedExercises)}
                      variant="soft"
                    />
                  ) : null}
                  <ReedSheetCloseButton accessibilityLabel="Close add exercise" onPress={onClose} />
                </>
              )}
            />

            {hasSearchContext ? (
              <BottomSheetFlatList
                contentContainerStyle={StyleSheet.flatten([styles.listContent, { paddingHorizontal: gutter }])}
                data={results}
                initialNumToRender={12}
                keyboardShouldPersistTaps="handled"
                keyExtractor={(item: CatalogItem) => item._id}
                ListEmptyComponent={<ReedText tone="muted" variant="caption">{isReady ? 'No exercises match.' : NOT_READY}</ReedText>}
                ListHeaderComponent={(
                  <View style={styles.resultsHeader}>
                    <ReedText tone="muted" variant="caption">Results</ReedText>
                    <ReedButton label="New exercise" onPress={() => openNewExercise(titleCase(searchedText))} variant="soft" />
                  </View>
                )}
                maxToRenderPerBatch={8}
                renderItem={({ item, index }: { item: CatalogItem; index: number }) => (
                  <CatalogRow {...row} isLast={index === results.length - 1} item={item} />
                )}
                showsVerticalScrollIndicator={false}
                style={styles.scroll}
                windowSize={7}
              />
            ) : (
              <BottomSheetScrollView
                contentContainerStyle={StyleSheet.flatten([styles.listContent, styles.browseContent, { paddingHorizontal: gutter }])}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
                style={styles.scroll}
              >
                <SegmentedControl<ListTab> compact onChange={setExerciseListTab} options={LIST_TABS} value={exerciseListTab} variant="pill" />
                <CatalogSection {...row} emptyLabel={list.empty} items={{ favorites, own, recents }[exerciseListTab]} />
                {exerciseListTab === 'own' ? (
                  <ReedButton label="New exercise" onPress={() => openNewExercise('')} variant="secondary" />
                ) : (
                  <CatalogSection {...row} items={suggested} title="Exercises" />
                )}
                {isReady ? null : <ReedText tone="muted" variant="caption">{NOT_READY}</ReedText>}
              </BottomSheetScrollView>
            )}

            <View style={[styles.dock, { paddingBottom: footerInset, paddingHorizontal: gutter }]}>
              <View style={styles.filterSummaryRow}>
                <ReedText numberOfLines={1} style={styles.filterSummaryLine} tone="muted" variant="caption">{filterSummary}</ReedText>
                <ReedButton
                  disabled={activeFilterCount === 0}
                  label="Clear"
                  onPress={() => {
                    blurActiveElementOnWeb();
                    setSelectedFocusAreas([]);
                    setSelectedTargetAreas([]);
                    setSelectedEquipment([]);
                    setDraftFocusAreas([]);
                    setDraftTargetAreas([]);
                    setDraftEquipment([]);
                    setExpandedBodyAreas([]);
                  }}
                  variant="quiet"
                />
              </View>

              <View style={[styles.searchShell, { backgroundColor: theme.colors.surfaceRaised }]}>
                <Ionicons color={String(theme.colors.inkMuted)} name="search" size={18} />
                <ReedSheetTextInput
                  accessibilityLabel="Search exercises"
                  onChangeText={setSearchText}
                  placeholder="Search exercises"
                  placeholderTextColor={String(theme.colors.inkMuted)}
                  selectionColor={String(theme.colors.accent)}
                  style={[styles.searchInput, bareInputStyle, { color: theme.colors.ink, fontFamily: theme.typography.body.fontFamily }]}
                  value={searchText}
                />
                <View style={[styles.searchDivider, { backgroundColor: theme.colors.lineStrong }]} />
                <Pressable
                  accessibilityLabel={activeFilterCount > 0 ? `Filters, ${activeFilterCount} active` : 'Filters'}
                  accessibilityRole="button"
                  onPress={openFilterSheet}
                  style={({ pressed }) => [styles.searchFilterButton, getTapScaleStyle(pressed)]}
                >
                  <Ionicons color={String(theme.colors.inkSecondary)} name="options-outline" size={18} />
                  <ReedText tone="secondary" variant="caption">Filters</ReedText>
                  {activeFilterCount > 0 ? (
                    <View style={[styles.searchFilterBadge, { backgroundColor: theme.colors.accentSoft }]}>
                      <ReedText tone="accent" variant="micro">{activeFilterCount}</ReedText>
                    </View>
                  ) : null}
                </Pressable>
              </View>
            </View>
          </>
        )}
      </View>
    </ReedSheet>
  );
}

type RowActions = {
  favoriteIds: ReadonlySet<Id<'exerciseCatalog'>>;
  onAdd: (exercise: CatalogItem) => void;
  onEditOwn: (exercise: CatalogItem) => void;
  onToggleFavorite: (exerciseCatalogId: Id<'exerciseCatalog'>) => void;
  onToggleSelected: (exerciseCatalogId: Id<'exerciseCatalog'>) => void;
  selectedExerciseIds: ReadonlySet<Id<'exerciseCatalog'>>;
};

function CatalogSection({ emptyLabel, items, title, ...row }: RowActions & { emptyLabel?: string; items: CatalogItem[]; title?: string }) {
  if (items.length === 0 && !emptyLabel) return null;
  return (
    <View style={styles.catalogSection}>
      {title ? <ReedText tone="muted" variant="caption">{title}</ReedText> : null}
      {items.length === 0 ? <ReedText tone="muted" variant="caption">{emptyLabel}</ReedText> : (
        <View style={styles.catalogList}>
          {items.map((item, index) => <CatalogRow {...row} isLast={index === items.length - 1} item={item} key={item._id} />)}
        </View>
      )}
    </View>
  );
}

function CatalogRow({ favoriteIds, isLast, item, onAdd, onEditOwn, onToggleFavorite, onToggleSelected, selectedExerciseIds }: RowActions & { isLast: boolean; item: CatalogItem }) {
  return (
    <CatalogRowView
      isFavorite={favoriteIds.has(item._id)}
      isLast={isLast}
      isSelected={selectedExerciseIds.has(item._id)}
      item={item}
      onAdd={onAdd}
      onEditOwn={onEditOwn}
      onToggleFavorite={onToggleFavorite}
      onToggleSelected={onToggleSelected}
    />
  );
}

const CatalogRowView = memo(function CatalogRowView({
  isFavorite,
  isLast,
  isSelected,
  item,
  onAdd,
  onEditOwn,
  onToggleFavorite,
  onToggleSelected,
}: Omit<RowActions, 'favoriteIds' | 'selectedExerciseIds'> & { isFavorite: boolean; isLast: boolean; isSelected: boolean; item: CatalogItem }) {
  const { theme } = useReedTheme();
  return (
    <View
      style={[
        styles.catalogRow,
        {
          borderBottomColor: theme.colors.line,
          borderBottomWidth: isLast ? 0 : 1,
        },
      ]}
    >
      <Pressable accessibilityLabel={`Add ${item.name}`} accessibilityRole="button" onPress={() => onAdd(item)} style={({ pressed }) => [styles.catalogRowPressable, getTapScaleStyle(pressed)]}>
        <ExerciseImage imageUrl={item.imageUrl} />
        <View style={styles.catalogRowCopy}>
          <ReedText numberOfLines={2} variant="bodyStrong">{item.name}</ReedText>
          <ReedText numberOfLines={1} tone="muted" variant="caption">
            {[
              item.isOwn ? 'Yours' : null,
              // Target areas are stored alphabetically; the muscle groups lead with the main one.
              item.primaryFocusAreas.includes('cardio') ? 'Cardio' : formatCatalogSlug(item.mainMuscleGroups[0]) ?? (item.primaryTargetAreas[0] && exerciseTargetAreaLabels[item.primaryTargetAreas[0]]),
              item.equipment[0] === 'none' ? null : formatCatalogSlug(item.equipment[0]),
            ].filter(Boolean).join(' · ')}
          </ReedText>
        </View>
      </Pressable>
      <Pressable accessibilityLabel={isSelected ? `Deselect ${item.name}` : `Select ${item.name}`} accessibilityRole="button" onPress={() => onToggleSelected(item._id)} style={({ pressed }) => [styles.catalogActionButton, getTapScaleStyle(pressed)]}>
        <Ionicons color={String(isSelected ? theme.colors.accentInk : theme.colors.inkSecondary)} name={isSelected ? 'checkmark-circle' : 'add-circle-outline'} size={22} />
      </Pressable>
      {item.isOwn ? (
        <Pressable accessibilityLabel={`Edit ${item.name}`} accessibilityRole="button" onPress={() => onEditOwn(item)} style={({ pressed }) => [styles.catalogActionButton, getTapScaleStyle(pressed)]}>
          <Ionicons color={String(theme.colors.inkMuted)} name="pencil" size={18} />
        </Pressable>
      ) : (
        <Pressable accessibilityLabel={isFavorite ? `Unfavorite ${item.name}` : `Favorite ${item.name}`} accessibilityRole="button" onPress={() => onToggleFavorite(item._id)} style={({ pressed }) => [styles.catalogActionButton, getTapScaleStyle(pressed)]}>
          <Ionicons color={String(isFavorite ? theme.colors.accentInk : theme.colors.inkMuted)} name={isFavorite ? 'star' : 'star-outline'} size={20} />
        </Pressable>
      )}
    </View>
  );
});

function FilterSection({
  emptyLabel,
  onClear,
  onSearchChange,
  onToggle,
  options,
  searchText,
  selectedCount,
   subtitle,
  title,
  valueIsSelected,
}: {
  emptyLabel: string;
  onClear: () => void;
  onSearchChange: (value: string) => void;
  onToggle: (value: string) => void;
  options: FilterOption[];
  searchText: string;
  selectedCount: number;
  subtitle: string;
  title: string;
  valueIsSelected: (value: string) => boolean;
}) {
  const { theme } = useReedTheme();

  return (
    <View style={styles.filterSectionBlock}>
      <View style={styles.filterSectionHeaderRow}>
        <View style={styles.filterSectionHeaderCopy}>
          <ReedText variant="bodyStrong">{title}</ReedText>
          <ReedText tone="muted" variant="caption">
            {subtitle}
          </ReedText>
        </View>
        <ReedButton disabled={selectedCount === 0} label="Clear" onPress={onClear} variant="quiet" />
      </View>

      <View style={[styles.filterSearchShell, { backgroundColor: theme.colors.surfaceRaised }]}>
        <Ionicons color={String(theme.colors.inkMuted)} name="search" size={16} />
        <ReedSheetTextInput
          onChangeText={onSearchChange}
          placeholder={`Find ${title.toLowerCase()}`}
          placeholderTextColor={String(theme.colors.inkMuted)}
          selectionColor={String(theme.colors.accent)}
          style={[
            styles.filterSearchInput,
            bareInputStyle,
            {
              color: theme.colors.ink,
              fontFamily: theme.typography.body.fontFamily,
            },
          ]}
          value={searchText}
        />
      </View>

      <View style={styles.filterOptionsList}>
        {options.length === 0 ? (
          <ReedText tone="muted" variant="caption">
            {emptyLabel}
          </ReedText>
        ) : (
          options.map(option => {
            const isSelected = valueIsSelected(option.value);

            return (
              <Pressable
                key={option.value}
                onPress={() => onToggle(option.value)}
                style={({ pressed }) => [
                  styles.filterOptionRow,
                  { backgroundColor: isSelected ? theme.colors.accentSoft : theme.colors.surfaceRaised, ...getTapScaleStyle(pressed) },
                ]}
              >
                <ReedText numberOfLines={1} style={styles.filterOptionLabel} variant="body">
                  {option.label}
                </ReedText>
                <Ionicons
                  color={String(isSelected ? theme.colors.accentInk : theme.colors.inkMuted)}
                  name={isSelected ? 'checkmark-circle' : 'ellipse-outline'}
                  size={20}
                />
              </Pressable>
            );
          })
        )}
      </View>
    </View>
  );
}

function BodyAreaTreeSection({
  expandedFocusAreas,
  focusOptions,
  onClear,
  onSearchChange,
  onToggleExpanded,
  onToggleFocus,
  onToggleTarget,
  searchText,
  selectedFocusAreas,
  selectedTargetAreas,
  targetOptions,
}: {
  expandedFocusAreas: string[];
  focusOptions: FilterOption[];
  onClear: () => void;
  onSearchChange: (value: string) => void;
  onToggleExpanded: (value: string) => void;
  onToggleFocus: (value: string) => void;
  onToggleTarget: (value: string) => void;
  searchText: string;
  selectedFocusAreas: string[];
  selectedTargetAreas: string[];
  targetOptions: FilterOption[];
}) {
  const { theme } = useReedTheme();
  const selectedCount = selectedFocusAreas.length + selectedTargetAreas.length;
  const visibleRows = buildBodyAreaTreeRows(focusOptions, targetOptions, searchText);
  const queryText = searchText.trim();

  return (
    <View style={styles.filterSectionBlock}>
      <View style={styles.filterSectionHeaderRow}>
        <View style={styles.filterSectionHeaderCopy}>
          <ReedText variant="bodyStrong">Body area</ReedText>
          <ReedText tone="muted" variant="caption">
            Pick a broad area or open it for a narrower choice.
          </ReedText>
        </View>
        <ReedButton disabled={selectedCount === 0} label="Clear" onPress={onClear} variant="quiet" />
      </View>

      <View style={[styles.filterSearchShell, { backgroundColor: theme.colors.surfaceRaised }]}>
        <Ionicons color={String(theme.colors.inkMuted)} name="search" size={16} />
        <ReedSheetTextInput
          onChangeText={onSearchChange}
          placeholder="Find body area"
          placeholderTextColor={String(theme.colors.inkMuted)}
          selectionColor={String(theme.colors.accent)}
          style={[
            styles.filterSearchInput,
            bareInputStyle,
            {
              color: theme.colors.ink,
              fontFamily: theme.typography.body.fontFamily,
            },
          ]}
          value={searchText}
        />
      </View>

      <View style={styles.filterOptionsList}>
        {visibleRows.length === 0 ? (
          <ReedText tone="muted" variant="caption">
            No body areas found.
          </ReedText>
        ) : (
          visibleRows.map(row => {
            const isParentSelected = selectedFocusAreas.includes(row.focus.value);
            const isExpanded = queryText.length > 0 || expandedFocusAreas.includes(row.focus.value);
            const selectedChildCount = row.visibleChildren.filter(child => selectedTargetAreas.includes(child.value)).length;
            const childOptions = isExpanded ? row.visibleChildren : [];

            return (
              <View key={row.focus.value} style={styles.filterTreeGroup}>
                <View style={[styles.filterOptionRow, { backgroundColor: isParentSelected ? theme.colors.accentSoft : theme.colors.surfaceRaised }]}>
                  <Pressable
                    onPress={() => onToggleFocus(row.focus.value)}
                    style={({ pressed }) => [styles.filterTreeParentToggle, getTapScaleStyle(pressed)]}
                  >
                    <ReedText numberOfLines={1} style={styles.filterOptionLabel} variant="body">
                      {row.focus.label}
                    </ReedText>
                    {selectedChildCount > 0 && !isParentSelected ? (
                      <ReedText style={styles.filterTreeCount} tone="muted" variant="caption">
                        {selectedChildCount}
                      </ReedText>
                    ) : null}
                  </Pressable>
                  {row.hasChildren ? (
                    <Pressable
                      onPress={() => onToggleExpanded(row.focus.value)}
                      style={({ pressed }) => [styles.filterTreeDisclosure, getTapScaleStyle(pressed)]}
                    >
                      <Ionicons
                        color={String(theme.colors.inkMuted)}
                        name={isExpanded ? 'chevron-up' : 'chevron-down'}
                        size={16}
                      />
                    </Pressable>
                  ) : null}
                  <Ionicons
                    color={String(isParentSelected ? theme.colors.accentInk : theme.colors.inkMuted)}
                    name={isParentSelected ? 'checkmark-circle' : 'ellipse-outline'}
                    size={20}
                  />
                </View>

                {childOptions.length > 0 ? (
                  <View style={styles.filterTreeChildren}>
                    {childOptions.map(child => {
                      const isChildSelected = isParentSelected || selectedTargetAreas.includes(child.value);

                      return (
                        <Pressable
                          key={child.value}
                          onPress={() => onToggleTarget(child.value)}
                          style={({ pressed }) => [
                            styles.filterTreeChildRow,
                            { backgroundColor: isChildSelected ? theme.colors.accentSoft : theme.colors.surfaceRaised, ...getTapScaleStyle(pressed) },
                          ]}
                        >
                          <ReedText numberOfLines={1} style={styles.filterOptionLabel} variant="caption">
                            {child.label}
                          </ReedText>
                          <Ionicons
                            color={String(isChildSelected ? theme.colors.accentInk : theme.colors.inkMuted)}
                            name={isChildSelected ? 'checkmark-circle' : 'ellipse-outline'}
                            size={18}
                          />
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}
              </View>
            );
          })
        )}
      </View>
    </View>
  );
}

function filterOptions(options: FilterOption[], query: string) {
  const queryText = query.trim().toLowerCase();
  if (!queryText) {
    return options;
  }

  return options.filter(option => option.label.toLowerCase().includes(queryText));
}

function toggleFilterValue(
  value: string,
  setValues: (updater: (current: string[]) => string[]) => void,
) {
  setValues(current =>
    current.includes(value) ? current.filter(existing => existing !== value) : [...current, value],
  );
}

function toggleDraftFocusArea(
  value: string,
  setFocusAreas: (updater: (current: string[]) => string[]) => void,
  setTargetAreas: (updater: (current: string[]) => string[]) => void,
  targetOptions: FilterOption[],
) {
  setFocusAreas(current => {
    const isSelected = current.includes(value);
    const next = isSelected ? current.filter(existing => existing !== value) : [...current, value];
    setTargetAreas(targets => removeTargetsForFocus(targets, value, targetOptions));
    return next;
  });
}

function toggleDraftTargetArea(
  value: string,
  setFocusAreas: (updater: (current: string[]) => string[]) => void,
  setTargetAreas: (updater: (current: string[]) => string[]) => void,
  targetOptions: FilterOption[],
) {
  const option = targetOptions.find(candidate => candidate.value === value);
  const parentFocusAreas = option?.parentFocusAreas ?? [];

  setFocusAreas(current => current.filter(focus => !parentFocusAreas.includes(focus)));
  setTargetAreas(current =>
    current.includes(value) ? current.filter(existing => existing !== value) : [...current, value],
  );
}

function removeTargetsForFocus(targets: string[], focusArea: string, targetOptions: FilterOption[]) {
  return targets.filter(target => {
    const option = targetOptions.find(candidate => candidate.value === target);
    return !(option?.parentFocusAreas?.includes(focusArea) ?? false);
  });
}

function getExpandedBodyAreas(
  selectedFocusAreas: string[],
  selectedTargetAreas: string[],
  targetOptions: FilterOption[],
) {
  const expanded = new Set(selectedFocusAreas);

  for (const target of selectedTargetAreas) {
    const option = targetOptions.find(candidate => candidate.value === target);
    for (const parent of option?.parentFocusAreas ?? []) {
      expanded.add(parent);
    }
  }

  return Array.from(expanded);
}

function buildBodyAreaTreeRows(focusOptions: FilterOption[], targetOptions: FilterOption[], query: string) {
  const queryText = query.trim().toLowerCase();

  return focusOptions
    .map(focus => {
      const children = targetOptions.filter(option => option.parentFocusAreas?.includes(focus.value));
      const matchingChildren = queryText.length === 0
        ? children
        : children.filter(option => option.label.toLowerCase().includes(queryText));
      const focusMatches = queryText.length === 0 || focus.label.toLowerCase().includes(queryText);
      const visibleChildren = queryText.length === 0 || focusMatches ? children : matchingChildren;

      if (!focusMatches && matchingChildren.length === 0) {
        return null;
      }

      return {
        focus,
        hasChildren: children.length > 0,
        visibleChildren,
      };
    })
    .filter(isTreeRow);
}

function isTreeRow(
  row: { focus: FilterOption; hasChildren: boolean; visibleChildren: FilterOption[] } | null,
): row is { focus: FilterOption; hasChildren: boolean; visibleChildren: FilterOption[] } {
  return row !== null;
}

function buildFilterSummary({
  focusOptions,
  selectedEquipment,
  selectedFocusAreas,
  selectedTargetAreas,
  targetOptions,
}: {
  focusOptions: FilterOption[];
  selectedEquipment: string[];
  selectedFocusAreas: string[];
  selectedTargetAreas: string[];
  targetOptions: FilterOption[];
}) {
  const focusLabels = selectedFocusAreas.map(
    value => focusOptions.find(option => option.value === value)?.label ?? value,
  );
  const targetLabels = selectedTargetAreas.map(
    value => targetOptions.find(option => option.value === value)?.label ?? value,
  );
  const focusAndTargetLabels = [...focusLabels, ...targetLabels];
  const focusPart =
    focusAndTargetLabels.length === 0
      ? 'Any body area'
      : focusAndTargetLabels.length <= 2
        ? focusAndTargetLabels.join(' + ')
        : `${focusAndTargetLabels.length} body filters`;
  const equipmentPart =
    selectedEquipment.length === 0
      ? 'Any equipment'
      : selectedEquipment.length <= 2
        ? selectedEquipment.join(' + ')
        : `${selectedEquipment.length} equipment`;

  return `${focusPart} • ${equipmentPart}`;
}

/** Typed in a search box, shown as an exercise's name. */
function titleCase(text: string) {
  return text.replace(/(^|[\s-])(\p{L})/gu, (_match, before: string, letter: string) => `${before}${letter.toUpperCase()}`);
}

function formatCatalogSlug(value: string | undefined) {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.toLowerCase() === 'calisthenics') return 'Bodyweight';
  const cleaned = trimmed.replace(/[-_]+/g, ' ');
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}
