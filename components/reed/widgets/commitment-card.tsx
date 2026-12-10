import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useMutation, useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { HapticPressable } from '@/components/ui/haptic-pressable';
import { ReedButton } from '@/components/ui/reed-button';
import { ReedText } from '@/components/ui/reed-text';
import { getTapScaleStyle } from '@/design/motion';
import { useReedTheme } from '@/design/provider';
import * as haptics from '@/design/haptics';
import { useFiveMinuteNow } from '@/components/home/use-five-minute-now';
import { WidgetCard } from './widget-card';

export type CommitmentRow = NonNullable<FunctionReturnType<typeof api.commitments.getById>>;

/**
 * A commitment Reed proposed in chat (M3). Reads it live, so the same card follows it from
 * proposal (Start it / Not now) to running (+1, skips) to its proof card, or a one-line receipt
 * when it was let go. One that counts itself from their logs has no +1.
 */
export function CommitmentCard({ commitmentId }: { commitmentId: Id<'commitments'> }) {
  const now = useFiveMinuteNow();
  const commitment = useQuery(api.commitments.getById, { commitmentId, now });
  return commitment ? <CommitmentView commitment={commitment} /> : null;
}

/** One commitment in whatever state it is in. Shared by the chat card and The Map. */
export function CommitmentView({ commitment }: { commitment: CommitmentRow }) {
  switch (commitment.status) {
    case 'proposed':
      return <ProposedCommitment commitment={commitment} />;
    case 'active':
      return <ActiveCommitment commitment={commitment} />;
    case 'completed':
    case 'partly':
      return <ProofCard commitment={commitment} />;
    default:
      return <CommitmentReceipt summary={commitment.resolutionSummary ?? `"${commitment.title}" was let go.`} />;
  }
}

/** Runs a mutation with feedback; the server's own words for a refusal (two already running). */
function useCommitmentAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run<T>(action: () => Promise<T>, feedback: (result: T) => void = () => haptics.saved()) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      feedback(await action());
    } catch (failure) {
      haptics.warning();
      setError(serverMessage(failure));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}

function serverMessage(failure: unknown) {
  const data = typeof failure === 'object' && failure !== null ? (failure as { data?: unknown }).data : undefined;
  return typeof data === 'string' && data ? data : 'That didn\'t save. Try again.';
}

function ProposedCommitment({ commitment }: { commitment: CommitmentRow }) {
  const { theme } = useReedTheme();
  const accept = useMutation(api.commitments.acceptCommitment);
  const release = useMutation(api.commitments.releaseCommitment);
  const { busy, error, run } = useCommitmentAction();
  const details = [commitment.dose, commitment.targetCount ? `${commitment.targetCount} times` : null, skipsLabel(commitment.reserveSkips, 'reserve skip')].filter(Boolean).join(' · ');

  return (
    <WidgetCard meta={dateSpan(commitment.startsOn, commitment.endsOn)} title={commitment.title}>
      <View style={{ gap: theme.spacing.sm }}>
        <ReedText tone="secondary" variant="body">{commitment.finishLine}</ReedText>
        {details ? <ReedText tone="muted" variant="caption">{details}</ReedText> : null}
        <Experiment experiment={commitment.experiment} />
        <IfThen text={commitment.woop?.ifThen} />
        {error ? <ReedText accessibilityRole="alert" tone="danger" variant="caption">{error}</ReedText> : null}
        <View style={[styles.actions, { gap: theme.spacing.sm }]}>
          <ReedButton disabled={busy} hapticTap label={busy ? 'Saving…' : 'Start it'} onPress={() => void run(() => accept({ commitmentId: commitment._id }), () => haptics.saved())} variant="soft" />
          <TextAction disabled={busy} label="Not now" onPress={() => void run(() => release({ commitmentId: commitment._id }), () => haptics.selection())} />
        </View>
      </View>
    </WidgetCard>
  );
}

function ActiveCommitment({ commitment }: { commitment: CommitmentRow }) {
  const { theme } = useReedTheme();
  const recordProgress = useMutation(api.commitments.recordProgress);
  const spendSkip = useMutation(api.commitments.useReserveSkip);
  const release = useMutation(api.commitments.releaseCommitment);
  const { busy, error, run } = useCommitmentAction();
  const skipsLeft = Math.max(0, commitment.reserveSkips - commitment.usedSkips);
  const counted = commitment.countsItself;
  const periodic = commitment.cadence === 'daily' || commitment.cadence === 'weekly';
  // A dose per day or week shows periods hit, then where this one stands; a total shows the running total.
  const progress = counted && commitment.progressLabel && !periodic
    ? commitment.progressLabel
    : commitment.targetCount ? `${commitment.completedCount} of ${commitment.targetCount}${counted && periodic ? ` ${commitment.cadence === 'weekly' ? 'weeks' : 'days'} hit` : ''}` : `${commitment.completedCount} done`;

  return (
    <WidgetCard meta={`Ends ${shortDay(commitment.endsOn)}`} title={commitment.title}>
      <View style={{ gap: theme.spacing.sm }}>
        <View style={[styles.progressRow, { gap: theme.spacing.sm }]}>
          <ReedText accessibilityLabel={`Progress: ${progress}`} variant="bodyStrong">{progress}</ReedText>
          <ReedText numberOfLines={2} style={styles.shrink} tone="secondary" variant="caption">{commitment.dose}</ReedText>
        </View>
        {counted && periodic && commitment.progressLabel ? <ReedText tone="secondary" variant="caption">{commitment.progressLabel}</ReedText> : null}
        <ReedText tone="muted" variant="caption">
          {[counted ? 'Counts itself from your logs' : null, commitment.reserveSkips === 0 ? null : skipsLeft ? `${skipsLabel(skipsLeft, 'reserve skip')} left` : 'No reserve skips left'].filter(Boolean).join(' · ')}
        </ReedText>
        <Experiment experiment={commitment.experiment} />
        <IfThen text={commitment.woop?.ifThen} />
        {error ? <ReedText accessibilityRole="alert" tone="danger" variant="caption">{error}</ReedText> : null}
        <View style={[styles.actions, { gap: theme.spacing.sm }]}>
          {counted ? null : (
            <ReedButton
              disabled={busy}
              hapticTap
              label="+1 done"
              onPress={() => void run(
                () => recordProgress({ commitmentId: commitment._id, completeIfTargetMet: true }),
                result => (result.status === 'completed' ? haptics.success() : haptics.saved()),
              )}
              variant="soft"
            />
          )}
          {skipsLeft > 0 ? <ReedButton disabled={busy} hapticTap label="Use skip" onPress={() => void run(() => spendSkip({ commitmentId: commitment._id }), () => haptics.selection())} variant="quiet" /> : null}
          <TextAction disabled={busy} label="Let it go" onPress={() => void run(() => release({ commitmentId: commitment._id }), () => haptics.selection())} />
        </View>
      </View>
    </WidgetCard>
  );
}

/** Finished or partly finished work, stated plainly. No counters of what was missed. */
function ProofCard({ commitment }: { commitment: CommitmentRow }) {
  const { theme } = useReedTheme();
  const finished = commitment.status === 'completed';
  return (
    <WidgetCard>
      <View style={{ gap: theme.spacing.sm }}>
        <View style={[styles.badge, { backgroundColor: theme.colors.accentSoft, borderRadius: theme.radii.pill }]}>
          <Ionicons color={String(theme.colors.accentInk)} name={finished ? 'ribbon-outline' : 'checkmark-outline'} size={14} />
          <ReedText style={{ color: theme.colors.accentInk }} variant="caption">{finished ? 'Finished' : 'Partly done'}</ReedText>
        </View>
        <ReedText variant="headline">{commitment.title}</ReedText>
        <ReedText tone="secondary" variant="body">{commitment.finishLine}</ReedText>
        {commitment.proof ? <ReedText variant="bodyStrong">{commitment.proof.headline}</ReedText> : null}
        <ReedText tone="muted" variant="caption">{dateSpan(commitment.startsOn, commitment.endsOn)}</ReedText>
        {commitment.resolutionSummary ? <ReedText tone="secondary" variant="caption">{commitment.resolutionSummary}</ReedText> : null}
      </View>
    </WidgetCard>
  );
}

/** A let-go commitment: one calm line, no surface, matching the probe receipt. */
function CommitmentReceipt({ summary }: { summary: string }) {
  const { theme } = useReedTheme();
  return (
    <View accessibilityLabel={summary} style={[styles.receipt, { gap: theme.spacing.xs }]}>
      <Ionicons color={String(theme.colors.inkMuted)} name="remove-circle-outline" size={16} />
      <ReedText numberOfLines={2} style={styles.shrink} tone="secondary" variant="caption">{summary}</ReedText>
    </View>
  );
}

/** An experiment: what Reed is testing with it, and what he'll check at the end. */
function Experiment({ experiment }: { experiment: CommitmentRow['experiment'] }) {
  const { theme } = useReedTheme();
  if (!experiment) return null;
  return (
    <View style={[styles.experiment, { gap: theme.spacing.xs }]}>
      <Ionicons color={String(theme.colors.accentInk)} name="flask-outline" size={14} style={styles.experimentIcon} />
      <ReedText style={[styles.shrink, { color: theme.colors.accentInk }]} variant="caption">
        {experiment.explanation ? `Tests whether: ${experiment.explanation}. ` : ''}At the end: {experiment.check}
      </ReedText>
    </View>
  );
}

function IfThen({ text }: { text?: string | null }) {
  return text ? <ReedText tone="muted" variant="caption">{text}</ReedText> : null;
}

function TextAction({ disabled, label, onPress }: { disabled?: boolean; label: string; onPress: () => void }) {
  return (
    <HapticPressable
      accessibilityRole="button"
      disabled={disabled}
      // The label stays aligned with the text above; the slop gives it a full-size target.
      hitSlop={{ bottom: 2, left: 8, right: 8, top: 2 }}
      onPress={onPress}
      style={({ pressed }) => [styles.textAction, getTapScaleStyle(pressed)]}
    >
      <ReedText tone="muted" variant="caption">{label}</ReedText>
    </HapticPressable>
  );
}

const skipsLabel = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** "Dec 8" from a local day; formatted in UTC so the day never shifts. */
function shortDay(day: string) {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));
}

function dateSpan(startsOn: string, endsOn: string) {
  return startsOn === endsOn ? shortDay(startsOn) : `${shortDay(startsOn)} – ${shortDay(endsOn)}`;
}

const styles = StyleSheet.create({
  actions: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  experiment: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    minWidth: 0,
  },
  experimentIcon: {
    marginTop: 2,
  },
  badge: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  progressRow: {
    alignItems: 'baseline',
    flexDirection: 'row',
    minWidth: 0,
  },
  receipt: {
    alignItems: 'center',
    flexDirection: 'row',
    minHeight: 32,
    paddingHorizontal: 4,
  },
  shrink: {
    flexShrink: 1,
  },
  textAction: {
    alignSelf: 'flex-start',
    justifyContent: 'center',
    minHeight: 40,
    paddingVertical: 6,
  },
});
