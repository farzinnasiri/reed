import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useMutation, useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { api } from '@/convex/_generated/api';
import { HapticPressable } from '@/components/ui/haptic-pressable';
import { ReedButton } from '@/components/ui/reed-button';
import { ReedText } from '@/components/ui/reed-text';
import { experimentLine, sureLabel, testLine } from '@/domains/reed/questions-view';
import * as haptics from '@/design/haptics';
import { getTapScaleStyle } from '@/design/motion';
import { useReedTheme } from '@/design/provider';

type Questions = FunctionReturnType<typeof api.questions.listMine>;
type OpenQuestion = Questions['open'][number];

/**
 * What Reed is figuring out (convex/questions.ts): each open question in his words, the
 * explanations still in play with how sure he is, the check or the experiment running on each,
 * and what he ruled out (folded away). Tapping a question opens the corrections: "This was it",
 * "Not this", or taking the question off the list. The last couple of settled questions follow as
 * one-line receipts. Hidden when there is nothing to show.
 */
export function QuestionsSection({ now }: { now: number }) {
  const { theme } = useReedTheme();
  const data = useQuery(api.questions.listMine, { now });
  const [openKey, setOpenKey] = useState<string | null>(null);
  if (!data || (!data.open.length && !data.settled.length)) return null;
  return (
    <View style={{ gap: theme.spacing.xs }}>
      <ReedText style={styles.groupLabel} tone="muted" variant="caption">Figuring out</ReedText>
      {data.open.length ? (
        <View style={[styles.list, { borderTopColor: theme.colors.line }]}>
          {data.open.map(question => (
            <QuestionRow
              expanded={openKey === question.key}
              key={question.key}
              onToggle={() => setOpenKey(current => (current === question.key ? null : question.key))}
              question={question}
            />
          ))}
        </View>
      ) : null}
      {data.settled.map(item => (
        <View accessibilityLabel={`Settled: ${item.conclusion}`} key={item.key} style={[styles.receipt, { gap: theme.spacing.xs }]}>
          <Ionicons color={String(theme.colors.inkMuted)} name="checkmark-circle-outline" size={16} />
          <ReedText numberOfLines={2} style={styles.shrink} tone="secondary" variant="caption">{item.conclusion}</ReedText>
        </View>
      ))}
    </View>
  );
}

function QuestionRow({ expanded, onToggle, question }: { expanded: boolean; onToggle: () => void; question: OpenQuestion }) {
  const { theme } = useReedTheme();
  const ruleOut = useMutation(api.questions.ruleOutExplanation);
  const confirm = useMutation(api.questions.confirmExplanation);
  const remove = useMutation(api.questions.removeQuestion);
  const [showRuledOut, setShowRuledOut] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggle() {
    setConfirmingRemove(false);
    setError(null);
    onToggle();
  }

  async function run(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
      haptics.saved();
    } catch {
      haptics.warning();
      setError('That didn\'t save. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const experiments = question.experiments ?? [];
  return (
    <View style={[styles.row, { borderBottomColor: theme.colors.line, gap: theme.spacing.sm }]}>
      <HapticPressable
        accessibilityHint={expanded ? 'Hides the corrections.' : 'Shows ways to correct Reed.'}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={toggle}
        style={({ pressed }) => [styles.trigger, getTapScaleStyle(pressed)]}
      >
        <ReedText style={styles.shrink} variant="headline">{question.question}</ReedText>
        <Ionicons color={String(theme.colors.inkMuted)} name={expanded ? 'chevron-up' : 'chevron-down'} size={16} style={styles.chevron} />
      </HapticPressable>

      {question.explanations.length === 0 ? (
        <ReedText tone="muted" variant="caption">No explanations yet.</ReedText>
      ) : question.explanations.map(explanation => {
        const experiment = experiments.find(item => item.explanation === explanation.key);
        return (
          <View key={explanation.key} style={{ gap: theme.spacing.xxs }}>
            <ReedText tone="secondary" variant="body">{explanation.text}</ReedText>
            <ReedText tone="muted" variant="caption">
              {[sureLabel(explanation.confidence), !experiment && explanation.test ? testLine(explanation.test) : null].filter(Boolean).join(' · ')}
            </ReedText>
            {experiment ? (
              <View style={[styles.experiment, { gap: theme.spacing.xs }]}>
                <Ionicons color={String(theme.colors.accentInk)} name="flask-outline" size={14} style={styles.experimentIcon} />
                <ReedText style={[styles.shrink, { color: theme.colors.accentInk }]} variant="caption">{experimentLine(experiment)}</ReedText>
              </View>
            ) : null}
            {expanded ? (
              <View style={[styles.actions, { gap: theme.spacing.sm }]}>
                <ReedButton
                  accessibilityLabel={`This was it: ${explanation.text}`}
                  disabled={busy}
                  hapticTap
                  label="This was it"
                  onPress={() => void run(() => confirm({ question: question.key, explanation: explanation.key }))}
                  variant="soft"
                />
                <TextAction
                  accessibilityLabel={`Not this: ${explanation.text}`}
                  disabled={busy}
                  label="Not this"
                  onPress={() => void run(() => ruleOut({ question: question.key, explanation: explanation.key }))}
                />
              </View>
            ) : null}
          </View>
        );
      })}

      {question.ruledOut.length ? (
        <View style={{ gap: theme.spacing.xxs }}>
          <HapticPressable
            accessibilityRole="button"
            accessibilityState={{ expanded: showRuledOut }}
            onPress={() => setShowRuledOut(value => !value)}
            style={({ pressed }) => [styles.foldToggle, getTapScaleStyle(pressed)]}
          >
            <ReedText tone="muted" variant="caption">Ruled out ({question.ruledOut.length})</ReedText>
            <Ionicons color={String(theme.colors.inkMuted)} name={showRuledOut ? 'chevron-up' : 'chevron-down'} size={14} />
          </HapticPressable>
          {showRuledOut ? question.ruledOut.map(item => (
            <ReedText key={item.key} tone="muted" variant="caption">
              {item.text}{/[.!?]$/.test(item.text) ? '' : '.'} {item.byThem ? 'You ruled it out.' : item.why}
            </ReedText>
          )) : null}
        </View>
      ) : null}

      {expanded ? (
        confirmingRemove ? (
          <View style={[styles.confirm, { backgroundColor: theme.colors.surface, borderRadius: theme.radii.md, gap: theme.spacing.sm }]}>
            <ReedText tone="secondary" variant="caption">Reed stops working on this one and won&apos;t bring it back.</ReedText>
            <View style={[styles.actions, { gap: theme.spacing.sm }]}>
              <ReedButton disabled={busy} hapticTap label="Remove it" onPress={() => void run(() => remove({ question: question.key }))} variant="quiet" />
              <TextAction disabled={busy} feedback label="Keep it" onPress={() => setConfirmingRemove(false)} />
            </View>
          </View>
        ) : (
          <TextAction disabled={busy} feedback label="Take this off the list" onPress={() => setConfirmingRemove(true)} />
        )
      ) : null}

      {error ? <ReedText accessibilityRole="alert" tone="danger" variant="caption">{error}</ReedText> : null}
    </View>
  );
}

/** A muted text button. Saves leave `feedback` off: they give their own when they land. */
function TextAction({ accessibilityLabel, disabled, feedback = false, label, onPress }: { accessibilityLabel?: string; disabled?: boolean; feedback?: boolean; label: string; onPress: () => void }) {
  return (
    <HapticPressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      disabled={disabled}
      feedback={feedback}
      hitSlop={{ bottom: 2, left: 8, right: 8, top: 2 }}
      onPress={onPress}
      style={({ pressed }) => [styles.textAction, getTapScaleStyle(pressed)]}
    >
      <ReedText tone="muted" variant="caption">{label}</ReedText>
    </HapticPressable>
  );
}

const styles = StyleSheet.create({
  actions: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: 4,
  },
  chevron: {
    marginTop: 4,
  },
  confirm: {
    padding: 12,
  },
  experiment: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    minWidth: 0,
  },
  experimentIcon: {
    marginTop: 2,
  },
  foldToggle: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    flexDirection: 'row',
    gap: 4,
    minHeight: 40,
  },
  groupLabel: {
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  list: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  receipt: {
    alignItems: 'center',
    flexDirection: 'row',
    minHeight: 32,
  },
  row: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 14,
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
  trigger: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: 12,
    justifyContent: 'space-between',
    minHeight: 44,
  },
});
