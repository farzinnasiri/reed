import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMutation, useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { Surface } from '@/components/ui/surface';
import { ReedText } from '@/components/ui/reed-text';
import { ReedButton } from '@/components/ui/reed-button';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { ScreenHeader } from '@/components/ui/screen-header';
import { blurActiveElementOnWeb } from '@/components/ui/focus';
import { getTapScaleStyle, runReedLayoutAnimation } from '@/design/motion';
import { useReedTheme } from '@/design/provider';
import { reedRadii, SCREEN_CONTENT_HORIZONTAL_MARGIN } from '@/design/system';
import { CreateGoalSheet } from './profile/goals-surface';
import { ProgressRow, getProgressRatio, getProgressSlices, type TrainingTarget } from './target-progress';

type StatusFilter = 'active' | 'completed' | 'missed';
type SortOrder = 'due' | 'most' | 'newest';

export function GoalsPageSurface({ onBack }: { onBack: () => void }) {
  const { theme } = useReedTheme();
  const insets = useSafeAreaInsets();
  const targets = useQuery(api.trainingTargets.list, { includeArchived: true });
  const refreshActiveTargets = useMutation(api.trainingTargets.refreshActive);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('active');
  const [sortOrder, setSortOrder] = useState<SortOrder>('due');
  const [isCreating, setIsCreating] = useState(false);
  const hasRequestedRefresh = useRef(false);
  const visibleTargets = useMemo(() => sortTargets((targets ?? []).filter(target => target.status === statusFilter), sortOrder), [sortOrder, statusFilter, targets]);

  useEffect(() => {
    if (targets === undefined || hasRequestedRefresh.current) {
      return;
    }

    hasRequestedRefresh.current = true;
    void refreshActiveTargets({});
  }, [refreshActiveTargets, targets]);

  function openCreateGoal() {
    blurActiveElementOnWeb();
    setIsCreating(true);
  }

  function closeCreateGoal() {
    blurActiveElementOnWeb();
    setIsCreating(false);
  }

  function goBack() {
    blurActiveElementOnWeb();
    onBack();
  }

  return (
    <ScrollView
      contentContainerStyle={[styles.content, { paddingBottom: 132, paddingHorizontal: SCREEN_CONTENT_HORIZONTAL_MARGIN, paddingTop: insets.top + theme.spacing.xl }]}
      showsVerticalScrollIndicator={false}
      style={[styles.root, { backgroundColor: theme.colors.canvas }]}
    >
      <ScreenHeader variant="identity" action={{ accessibilityLabel: 'Create goal', iconName: 'add', onPress: openCreateGoal }}>
        <Pressable accessibilityHint="Returns home." accessibilityLabel="Goals, back" accessibilityRole="button" onPress={goBack} style={({ pressed }) => [styles.backRow, getTapScaleStyle(pressed)]}>
          <Ionicons color={String(theme.colors.inkMuted)} name="chevron-back" size={20} />
          <ReedText variant="title">Goals</ReedText>
        </Pressable>
      </ScreenHeader>

      {/* The header already names the page: the filters sit on the canvas, not in a titled card. */}
      <View style={styles.filters}>
        <SegmentedControl<StatusFilter>
          compact
          onChange={setStatusFilter}
          options={[
            { label: 'Active', value: 'active' },
            { label: 'Done', value: 'completed' },
            { label: 'Missed', value: 'missed' },
          ]}
          value={statusFilter}
        />
        <SegmentedControl<SortOrder>
          compact
          onChange={setSortOrder}
          options={[
            { label: 'Due', value: 'due' },
            { label: 'Progress', value: 'most' },
            { label: 'New', value: 'newest' },
          ]}
          value={sortOrder}
        />
      </View>

      {targets === undefined ? (
        <View style={styles.loadingRow}><ActivityIndicator color={String(theme.colors.accent)} /><ReedText tone="muted">Loading goals.</ReedText></View>
      ) : visibleTargets.length === 0 ? (
        <Surface style={styles.card}><ReedText variant="bodyStrong">No goals here.</ReedText><ReedText tone="muted" variant="caption">Try another filter or create a new measurable goal.</ReedText><ReedButton label="New goal" onPress={openCreateGoal} /></Surface>
      ) : (
        visibleTargets.map(target => <GoalDetailCard key={target._id} target={target} />)
      )}

      <CreateGoalSheet visible={isCreating} onClose={closeCreateGoal} />
    </ScrollView>
  );
}

function GoalDetailCard({ target }: { target: TrainingTarget }) {
  const { theme } = useReedTheme();
  const completeManually = useMutation(api.trainingTargets.completeManually);
  const archive = useMutation(api.trainingTargets.archive);
  const recompute = useMutation(api.trainingTargets.recompute);
  const [isOpen, setIsOpen] = useState(false);
  const pendingAction = useRef<'archive' | 'complete' | 'recompute' | null>(null);
  const [actionsLocked, setActionsLocked] = useState(false);
  const progressSlices = getProgressSlices(target);
  const canRecompute = target.status === 'active' || (target.status === 'completed' && target.completionSource !== 'manual');

  function run(action: 'archive' | 'complete' | 'recompute', work: () => Promise<unknown>) {
    if (pendingAction.current) return;
    pendingAction.current = action;
    setActionsLocked(true);
    void work().finally(() => {
      pendingAction.current = null;
      setActionsLocked(false);
    });
  }

  function toggle() {
    runReedLayoutAnimation();
    setIsOpen(current => !current);
  }

  return (
    <Surface style={[styles.card, styles.goalCard, target.status === 'archived' && styles.archivedGoalCard]}>
      <Pressable onPress={toggle} style={({ pressed }) => [styles.goalHeader, getTapScaleStyle(pressed)]}>
        <View style={styles.goalHeaderCopy}>
          <View style={styles.goalTitleRow}>
            <ReedText numberOfLines={1} variant="bodyStrong" style={styles.goalTitle}>{target.title}</ReedText>
            <View style={[styles.statusPill, { borderColor: getStatusColor(target.status, theme) }]}>
              <ReedText tone={target.status === 'missed' ? 'danger' : 'muted'} variant="caption">{statusLabel(target.status)}</ReedText>
            </View>
          </View>
          <ReedText numberOfLines={2} tone="muted" variant="caption">{target.previewText}</ReedText>
        </View>
        <Ionicons color={String(theme.colors.inkMuted)} name={isOpen ? 'chevron-up' : 'chevron-down'} size={18} />
      </Pressable>

      <View style={styles.goalProgressStack}>
        {progressSlices.map(slice => (
          <ProgressRow key={slice.label} slice={slice} />
        ))}
      </View>
      <View style={styles.metaRow}>
        <ReedText tone="muted" variant="caption">{target.rule.cadence === 'daily' ? 'Daily target' : target.rule.cadence === 'weekly' ? 'Weekly target' : 'Target'}</ReedText>
        <ReedText tone="muted" variant="caption">Due {formatDate(target.endsAt)}</ReedText>
      </View>

      {isOpen ? (
        <View style={styles.detailStack}>
          <View style={[styles.detailBox, { borderColor: theme.colors.line }]}> 
            <ReedText tone="muted" variant="caption">Required</ReedText>
            <ReedText variant="bodyStrong">{target.progressSummary.requiredLabel}</ReedText>
          </View>
          {target.progressSummary.totalPeriods ? (
            <View style={[styles.detailBox, { borderColor: theme.colors.line }]}> 
              <ReedText tone="muted" variant="caption">Periods</ReedText>
              <ReedText variant="bodyStrong">{target.progressSummary.satisfiedPeriods ?? 0}/{target.progressSummary.totalPeriods}</ReedText>
            </View>
          ) : null}
          {target.notes ? (
            <View style={[styles.detailBox, { borderColor: theme.colors.line }]}> 
              <ReedText tone="muted" variant="caption">Notes</ReedText>
              <ReedText variant="caption">{target.notes}</ReedText>
            </View>
          ) : null}
          {target.completionSource ? <ReedText tone="muted" variant="caption">{target.completionSource === 'verified' ? 'Completed from your logs.' : 'Marked complete manually.'}</ReedText> : null}
          <View style={styles.actionRow}>
            {target.status === 'active' ? (
              <IconAction
                accessibilityLabel="Mark goal complete"
                disabled={actionsLocked}
                icon="checkmark-done-outline"
                onPress={() => run('complete', () => completeManually({ targetId: target._id }))}
              />
            ) : null}
            {canRecompute ? (
              <IconAction
                accessibilityLabel="Recompute goal progress"
                disabled={actionsLocked}
                icon="refresh-outline"
                onPress={() => run('recompute', () => recompute({ targetId: target._id }))}
              />
            ) : null}
            {target.status !== 'archived' ? (
              <IconAction
                accessibilityLabel="Archive goal"
                disabled={actionsLocked}
                icon="archive-outline"
                onPress={() => run('archive', () => archive({ targetId: target._id }))}
              />
            ) : null}
          </View>
        </View>
      ) : null}
    </Surface>
  );
}

function IconAction({ accessibilityLabel, disabled, icon, onPress }: { accessibilityLabel: string; disabled?: boolean; icon: keyof typeof Ionicons.glyphMap; onPress: () => void }) {
  const { theme } = useReedTheme();
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      hitSlop={{ bottom: 8, left: 8, right: 8, top: 8 }}
      onPress={onPress}
      style={({ pressed }) => [styles.iconAction, disabled ? { opacity: 0.4 } : null, getTapScaleStyle(pressed)]}
    >
      <Ionicons color={String(theme.colors.inkMuted)} name={icon} size={20} />
    </Pressable>
  );
}

function sortTargets(targets: TrainingTarget[], sortOrder: SortOrder) {
  return [...targets].sort((left, right) => {
    if (sortOrder === 'most') return getProgressRatio(right) - getProgressRatio(left);
    if (sortOrder === 'newest') return right.createdAt - left.createdAt;
    return left.endsAt - right.endsAt;
  });
}

function formatDate(ts: number) {
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(ts));
}

function getStatusColor(status: TrainingTarget['status'], theme: ReturnType<typeof useReedTheme>['theme']) {
  if (status === 'active') return theme.colors.accent;
  if (status === 'completed') return theme.colors.successInk;
  if (status === 'missed') return theme.colors.dangerInk;
  return theme.colors.inkMuted;
}

function statusLabel(status: TrainingTarget['status']) {
  if (status === 'completed') return 'Achieved';
  return status[0].toUpperCase() + status.slice(1);
}

const styles = StyleSheet.create({
  actionRow: { alignItems: 'center', alignSelf: 'flex-end', flexDirection: 'row', gap: 16, paddingTop: 2 },
  // Matches the Map header: a 44pt target level with the + button.
  backRow: { alignItems: 'center', flexDirection: 'row', gap: 6, minHeight: 44 },
  card: { borderRadius: reedRadii.card },
  archivedGoalCard: { opacity: 0.72 },
  content: { gap: 14 },
  detailBox: { borderRadius: reedRadii.lg, borderWidth: 1, gap: 3, padding: 12 },
  detailStack: { gap: 10, paddingTop: 4 },
  goalHeader: { alignItems: 'center', flexDirection: 'row', gap: 10 },
  goalHeaderCopy: { flex: 1, gap: 4, minWidth: 0 },
  goalCard: { overflow: 'hidden' },
  goalProgressStack: { gap: 10 },
  goalTitle: { flex: 1 },
  goalTitleRow: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  filters: { gap: 8 },
  loadingRow: { alignItems: 'center', flexDirection: 'row', gap: 10, minHeight: 72 },
  metaRow: { flexDirection: 'row', gap: 12, justifyContent: 'space-between' },
  root: { flex: 1 },
  statusPill: { borderRadius: reedRadii.pill, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 3 },
  iconAction: { alignItems: 'center', justifyContent: 'center', padding: 4 },
});
