import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMutation, useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { HapticPressable } from '@/components/ui/haptic-pressable';
import { ReedButton } from '@/components/ui/reed-button';
import { ReedText } from '@/components/ui/reed-text';
import { ScreenHeader } from '@/components/ui/screen-header';
import { bareInputStyle, blurActiveElementOnWeb } from '@/components/ui/focus';
import { useFiveMinuteNow } from '@/components/home/use-five-minute-now';
import { CommitmentView } from '@/components/reed/widgets/commitment-card';
import { getTapScaleStyle } from '@/design/motion';
import { useReedTheme } from '@/design/provider';
import { SCREEN_CONTENT_HORIZONTAL_MARGIN } from '@/design/system';
import * as haptics from '@/design/haptics';

type JourneyStatus = 'leading' | 'supporting' | 'seasonal' | 'dormant' | 'not_started' | 'archived';
type Confidence = 'guessing' | 'fairly_sure' | 'confident';

type MapJourney = {
  slug: string;
  title: string;
  status: JourneyStatus;
  proposedStatus: JourneyStatus | null;
  proposalReason: string | null;
  beliefLine: string;
  confidence: Confidence;
  limiter: string | null;
  trackingMetric: string | null;
  evidenceSummary: string | null;
  lastEvidenceAt: number;
  editedByPerson: boolean;
  updatedAt: number;
  beliefs: Array<{ key: string; statement: string; confidence: Confidence; editedByPerson: boolean }>;
  recentActivityCount: number;
};

const VISIBLE_GROUPS: Array<{ status: Exclude<JourneyStatus, 'archived'>; label: string }> = [
  { status: 'leading', label: 'Leading' },
  { status: 'supporting', label: 'Supporting' },
  { status: 'seasonal', label: 'Seasonal' },
  { status: 'dormant', label: 'Dormant' },
  { status: 'not_started', label: 'Not started' },
];

const STATUS_OPTIONS: Array<{ value: JourneyStatus; label: string }> = [
  { value: 'leading', label: 'Leading' },
  { value: 'supporting', label: 'Supporting' },
  { value: 'seasonal', label: 'Seasonal' },
  { value: 'dormant', label: 'Dormant' },
  { value: 'not_started', label: 'Not started' },
  { value: 'archived', label: 'Archive' },
];

function statusLabel(status: JourneyStatus) {
  return STATUS_OPTIONS.find(option => option.value === status)?.label ?? status;
}

function confidenceLabel(confidence: Confidence) {
  if (confidence === 'guessing') return 'Guessing';
  if (confidence === 'fairly_sure') return 'Fairly sure';
  return 'Confident';
}

/**
 * The Map (M1.3): a calm view of the person's movement journeys with Reed's one-line belief about
 * each, focus-shift proposals confirmed in one tap, and inline corrections. Their commitments (M3)
 * sit on top when there are any. Opens from Home; not a tab.
 */
export function MapPageSurface({ onBack }: { onBack: () => void }) {
  const { theme } = useReedTheme();
  const insets = useSafeAreaInsets();
  const now = useFiveMinuteNow();
  const data = useQuery(api.journeys.getMap, { now });
  const createOrUpdateJourney = useMutation(api.journeys.createOrUpdateJourney);

  const [expandedSlug, setExpandedSlug] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newStatus, setNewStatus] = useState<Exclude<JourneyStatus, 'archived'>>('leading');
  const [newBelief, setNewBelief] = useState('');
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  function goBack() {
    blurActiveElementOnWeb();
    onBack();
  }

  function toggleAdd() {
    blurActiveElementOnWeb();
    setAddError(null);
    setAdding(current => !current);
  }

  async function saveNewJourney() {
    const title = newTitle.trim();
    if (!title) {
      setAddError('Give this thread a name.');
      return;
    }
    setAddBusy(true);
    setAddError(null);
    try {
      await createOrUpdateJourney({
        title,
        status: newStatus,
        ...(newBelief.trim() ? { beliefLine: newBelief.trim() } : {}),
      });
      haptics.saved();
      setNewTitle('');
      setNewBelief('');
      setNewStatus('leading');
      setAdding(false);
    } catch {
      haptics.warning();
      setAddError('Could not add this journey. Try again.');
    } finally {
      setAddBusy(false);
    }
  }

  const journeys = (data?.journeys ?? []) as MapJourney[];
  const groups = VISIBLE_GROUPS.map(group => ({
    ...group,
    items: journeys.filter(item => item.status === group.status),
  })).filter(group => group.items.length > 0);

  return (
    <ScrollView
      contentContainerStyle={[
        styles.content,
        {
          paddingBottom: 96 + insets.bottom,
          paddingHorizontal: SCREEN_CONTENT_HORIZONTAL_MARGIN,
          paddingTop: insets.top + theme.spacing.xl,
        },
      ]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      style={[styles.root, { backgroundColor: theme.colors.canvas }]}
    >
      <ScreenHeader
        variant="identity"
        action={{
          accessibilityLabel: adding ? 'Close add journey' : 'Add journey',
          iconName: adding ? 'close' : 'add',
          onPress: toggleAdd,
        }}
      >
        <Pressable accessibilityHint="Returns home." accessibilityLabel="Map, back" accessibilityRole="button" onPress={goBack} style={({ pressed }) => [styles.backRow, getTapScaleStyle(pressed)]}>
          <Ionicons color={String(theme.colors.inkMuted)} name="chevron-back" size={20} />
          <ReedText numberOfLines={1} variant="title">Map</ReedText>
        </Pressable>
      </ScreenHeader>

      {adding ? (
        <View style={[styles.addPanel, { backgroundColor: theme.colors.surface, borderRadius: theme.radii.card }]}>
          <ReedText variant="bodyStrong">Add a thread</ReedText>
          <View style={[styles.inputBox, { borderColor: theme.colors.lineStrong, backgroundColor: theme.colors.canvas, borderRadius: theme.radii.md }]}>
            <TextInput
              accessibilityLabel="Journey name"
              maxLength={80}
              onChangeText={setNewTitle}
              placeholder="e.g. Wakeboarding, Handstand, Salsa"
              placeholderTextColor={String(theme.colors.inkMuted)}
              style={[styles.input, { color: theme.colors.ink, fontFamily: theme.typography.body.fontFamily }, bareInputStyle]}
              value={newTitle}
            />
          </View>
          <View style={styles.pillRow}>
            {VISIBLE_GROUPS.map(option => {
              const selected = newStatus === option.status;
              return (
                <HapticPressable
                  key={option.status}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => setNewStatus(option.status)}
                  style={({ pressed }) => [
                    styles.pill,
                    {
                      borderRadius: theme.radii.pill,
                      backgroundColor: selected ? theme.colors.accentSoft : theme.colors.canvas,
                      borderColor: selected ? theme.colors.accent : theme.colors.line,
                    },
                    getTapScaleStyle(pressed),
                  ]}
                >
                  <ReedText style={{ color: selected ? theme.colors.accentInk : theme.colors.inkSecondary }} variant="caption">
                    {option.label}
                  </ReedText>
                </HapticPressable>
              );
            })}
          </View>
          <View style={[styles.inputBox, { borderColor: theme.colors.lineStrong, backgroundColor: theme.colors.canvas, borderRadius: theme.radii.md }]}>
            <TextInput
              accessibilityLabel="What is going on with this thread"
              maxLength={400}
              onChangeText={setNewBelief}
              placeholder="Where it stands right now (optional)"
              placeholderTextColor={String(theme.colors.inkMuted)}
              style={[styles.input, { color: theme.colors.ink, fontFamily: theme.typography.body.fontFamily }, bareInputStyle]}
              value={newBelief}
            />
          </View>
          {addError ? <ReedText accessibilityRole="alert" tone="danger" variant="caption">{addError}</ReedText> : null}
          <View style={styles.rowActions}>
            <ReedButton disabled={addBusy} hapticTap label={addBusy ? 'Adding…' : 'Add'} onPress={() => void saveNewJourney()} variant="soft" />
            <HapticPressable accessibilityRole="button" onPress={toggleAdd} style={({ pressed }) => [styles.quietButton, getTapScaleStyle(pressed)]}>
              <ReedText tone="muted" variant="caption">Cancel</ReedText>
            </HapticPressable>
          </View>
        </View>
      ) : null}

      <CommitmentsSection />

      {data === undefined ? (
        <View style={styles.loading}>
          <ActivityIndicator color={String(theme.colors.inkMuted)} />
        </View>
      ) : groups.length === 0 ? (
        <View style={styles.empty}>
          <ReedText variant="headline">Nothing mapped yet</ReedText>
          <ReedText tone="secondary" variant="body">
            As you train and talk, Reed notices which sports lead and which are simmering. You can also add a thread now with +.
          </ReedText>
        </View>
      ) : (
        <View style={{ gap: theme.spacing.xl }}>
          {groups.map(group => (
            <View key={group.status} style={{ gap: theme.spacing.xs }}>
              <ReedText tone="muted" variant="caption" style={styles.groupLabel}>{group.label}</ReedText>
              <View style={[styles.groupList, { borderTopColor: theme.colors.line }]}>
                {group.items.map(journey => (
                  <JourneyRow
                    key={journey.slug}
                    expanded={expandedSlug === journey.slug}
                    journey={journey}
                    onToggle={() => setExpandedSlug(current => (current === journey.slug ? null : journey.slug))}
                  />
                ))}
              </View>
            </View>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

const RECENT_PROOFS_SHOWN = 3;

/** Running, waiting on a yes, and recently finished. Each subsection shows only when it has items; nothing at all when none do. */
function CommitmentsSection() {
  const { theme } = useReedTheme();
  const commitments = useQuery(api.commitments.listMine, {});
  if (!commitments?.length) return null;
  const sections = [
    { label: 'Running', items: commitments.filter(item => item.status === 'active') },
    { label: 'Waiting on you', items: commitments.filter(item => item.status === 'proposed') },
    { label: 'Finished', items: commitments.filter(item => item.status === 'completed' || item.status === 'partly').slice(0, RECENT_PROOFS_SHOWN) },
  ].filter(section => section.items.length > 0);
  if (!sections.length) return null;
  return (
    <View style={{ gap: theme.spacing.lg }}>
      {sections.map(section => (
        <View key={section.label} style={{ gap: theme.spacing.sm }}>
          <ReedText style={styles.groupLabel} tone="muted" variant="caption">{section.label}</ReedText>
          {section.items.map(item => <CommitmentView commitment={item} key={item._id} />)}
        </View>
      ))}
    </View>
  );
}

function JourneyRow({ expanded, journey, onToggle }: { expanded: boolean; journey: MapJourney; onToggle: () => void }) {
  const { theme } = useReedTheme();
  const setStatus = useMutation(api.journeys.setJourneyStatus);
  const confirmProposal = useMutation(api.journeys.confirmJourneyProposal);
  const dismissProposal = useMutation(api.journeys.dismissJourneyProposal);
  const updateBelief = useMutation(api.journeys.updateJourneyBelief);

  const [beliefDraft, setBeliefDraft] = useState(journey.beliefLine);
  const [limiterDraft, setLimiterDraft] = useState(journey.limiter ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleRow() {
    if (!expanded) {
      setBeliefDraft(journey.beliefLine);
      setLimiterDraft(journey.limiter ?? '');
      setError(null);
    }
    onToggle();
  }

  async function run(action: () => Promise<unknown>, closeAfter = false) {
    setBusy(true);
    setError(null);
    try {
      await action();
      haptics.saved();
      if (closeAfter) onToggle();
    } catch {
      haptics.warning();
      setError('Could not save that change. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const metaBits = [
    journey.editedByPerson ? 'Set by you' : confidenceLabel(journey.confidence),
    journey.recentActivityCount > 0 ? `${journey.recentActivityCount} recent` : null,
  ].filter(Boolean);

  return (
    <View style={[styles.journeyRow, { borderBottomColor: theme.colors.line }]}>
      <HapticPressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={toggleRow}
        style={({ pressed }) => [styles.journeyTrigger, getTapScaleStyle(pressed)]}
      >
        <View style={styles.titleRow}>
          <View style={styles.titleLeft}>
            {journey.status === 'leading' ? (
              <View style={[styles.leadingDot, { backgroundColor: theme.colors.accent }]} />
            ) : null}
            <ReedText style={styles.shrink} variant="headline">{journey.title}</ReedText>
          </View>
          <ReedText numberOfLines={1} style={styles.meta} tone="muted" variant="caption">{metaBits.join(' · ')}</ReedText>
        </View>
        <ReedText tone="secondary" variant="body">{journey.beliefLine}</ReedText>
        {journey.limiter ? (
          <ReedText tone="muted" variant="caption">Limiter: {journey.limiter}</ReedText>
        ) : null}
      </HapticPressable>

      {journey.proposedStatus ? (
        <View style={[styles.proposalBox, { backgroundColor: theme.colors.surface, borderRadius: theme.radii.md, borderColor: theme.colors.lineStrong }]}>
          <ReedText variant="caption" style={{ color: theme.colors.accentInk }}>
            Reed thinks this shifted to {statusLabel(journey.proposedStatus)}
          </ReedText>
          {journey.proposalReason ? (
            <ReedText tone="secondary" variant="caption">{journey.proposalReason}</ReedText>
          ) : null}
          <View style={styles.rowActions}>
            <HapticPressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void run(() => confirmProposal({ slug: journey.slug }))}
              style={({ pressed }) => [
                styles.pill,
                { borderRadius: theme.radii.pill, backgroundColor: theme.colors.accentSoft, borderColor: theme.colors.accent },
                getTapScaleStyle(pressed),
              ]}
            >
              <ReedText style={{ color: theme.colors.accentInk }} variant="caption">That&apos;s right</ReedText>
            </HapticPressable>
            <HapticPressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void run(() => dismissProposal({ slug: journey.slug }))}
              style={({ pressed }) => [
                styles.pill,
                { borderRadius: theme.radii.pill, backgroundColor: theme.colors.canvas, borderColor: theme.colors.lineStrong },
                getTapScaleStyle(pressed),
              ]}
            >
              <ReedText tone="secondary" variant="caption">Not quite</ReedText>
            </HapticPressable>
          </View>
        </View>
      ) : null}

      {expanded ? (
        <View style={[styles.editPanel, { backgroundColor: theme.colors.surface, borderRadius: theme.radii.md }]}>
          <View style={styles.pillRow}>
            {STATUS_OPTIONS.map(option => {
              const selected = journey.status === option.value;
              return (
                <HapticPressable
                  key={option.value}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  disabled={busy}
                  onPress={() => void run(() => setStatus({ slug: journey.slug, status: option.value }), option.value === 'archived')}
                  style={({ pressed }) => [
                    styles.pill,
                    {
                      borderRadius: theme.radii.pill,
                      backgroundColor: selected ? theme.colors.accentSoft : theme.colors.canvas,
                      borderColor: selected ? theme.colors.accent : theme.colors.line,
                    },
                    getTapScaleStyle(pressed),
                  ]}
                >
                  <ReedText style={{ color: selected ? theme.colors.accentInk : theme.colors.inkSecondary }} variant="caption">
                    {option.label}
                  </ReedText>
                </HapticPressable>
              );
            })}
          </View>

          <View style={[styles.inputBox, { borderColor: theme.colors.lineStrong, backgroundColor: theme.colors.canvas, borderRadius: theme.radii.md }]}>
            <TextInput
              accessibilityLabel={`Edit Reed's read on ${journey.title}`}
              maxLength={400}
              multiline
              onChangeText={setBeliefDraft}
              placeholder="What Reed believes about this thread"
              placeholderTextColor={String(theme.colors.inkMuted)}
              style={[styles.input, { color: theme.colors.ink, fontFamily: theme.typography.body.fontFamily }, bareInputStyle]}
              value={beliefDraft}
            />
          </View>

          <View style={[styles.inputBox, { borderColor: theme.colors.lineStrong, backgroundColor: theme.colors.canvas, borderRadius: theme.radii.md }]}>
            <TextInput
              accessibilityLabel={`Current limiter for ${journey.title}`}
              maxLength={200}
              onChangeText={setLimiterDraft}
              placeholder="Current limiter (optional, e.g. forearm grip)"
              placeholderTextColor={String(theme.colors.inkMuted)}
              style={[styles.input, { color: theme.colors.ink, fontFamily: theme.typography.body.fontFamily }, bareInputStyle]}
              value={limiterDraft}
            />
          </View>

          {journey.beliefs.length > 0 ? (
            <View style={{ gap: theme.spacing.xxs }}>
              <ReedText tone="muted" variant="micro">Related beliefs</ReedText>
              {journey.beliefs.map(belief => (
                <ReedText key={belief.key} tone="secondary" variant="caption">· {belief.statement}</ReedText>
              ))}
            </View>
          ) : null}

          <View style={styles.rowActions}>
            <ReedButton
              disabled={busy}
              hapticTap
              label={busy ? 'Saving…' : 'Save'}
              onPress={() => {
                const cleanLine = beliefDraft.trim();
                if (!cleanLine) {
                  setError('Write a short line, or archive the thread.');
                  return;
                }
                void run(() => updateBelief({ slug: journey.slug, beliefLine: cleanLine, limiter: limiterDraft.trim() }), true);
              }}
              variant="soft"
            />
            <HapticPressable accessibilityRole="button" onPress={onToggle} style={({ pressed }) => [styles.quietButton, getTapScaleStyle(pressed)]}>
              <ReedText tone="muted" variant="caption">Done</ReedText>
            </HapticPressable>
          </View>
        </View>
      ) : null}

      {error ? <ReedText accessibilityRole="alert" style={styles.rowError} tone="danger" variant="caption">{error}</ReedText> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  addPanel: {
    gap: 12,
    padding: 16,
  },
  backRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    minHeight: 44,
  },
  content: {
    gap: 20,
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
  },
  editPanel: {
    gap: 12,
    marginTop: 12,
    padding: 14,
  },
  empty: {
    gap: 8,
    paddingVertical: 32,
  },
  groupLabel: {
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  groupList: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  input: {
    fontSize: 16,
    minWidth: 0,
    paddingVertical: 8,
  },
  inputBox: {
    borderWidth: 1,
    minHeight: 40,
    minWidth: 0,
    paddingHorizontal: 12,
  },
  journeyRow: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 14,
  },
  journeyTrigger: {
    gap: 4,
  },
  leadingDot: {
    borderRadius: 4,
    height: 8,
    width: 8,
  },
  loading: {
    alignItems: 'center',
    paddingVertical: 48,
  },
  pill: {
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  proposalBox: {
    borderWidth: 1,
    gap: 8,
    marginTop: 10,
    padding: 12,
  },
  quietButton: {
    justifyContent: 'center',
    minHeight: 40,
    paddingHorizontal: 8,
  },
  root: {
    flex: 1,
  },
  rowActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
  },
  meta: {
    flexShrink: 0,
    maxWidth: '45%',
  },
  rowError: {
    marginTop: 8,
  },
  shrink: {
    flexShrink: 1,
  },
  titleLeft: {
    alignItems: 'center',
    flexDirection: 'row',
    flexShrink: 1,
    gap: 8,
    minWidth: 0,
  },
  titleRow: {
    // Center, not baseline: the leading dot has no baseline to align.
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    justifyContent: 'space-between',
  },
});
