import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { Platform, StyleSheet, TextInput, View } from 'react-native';
import { useMutation, useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { HapticPressable } from '@/components/ui/haptic-pressable';
import { ReedButton } from '@/components/ui/reed-button';
import { ReedText } from '@/components/ui/reed-text';
import { bareInputStyle } from '@/components/ui/focus';
import { getTapScaleStyle } from '@/design/motion';
import { useReedTheme } from '@/design/provider';
import * as haptics from '@/design/haptics';
import { ReplyChip } from '../reply-chip';
import { WidgetCard } from './widget-card';
import type { ReedWidgetActions } from './registry';

type TestSpec = { mode: 'timed_hold' | 'max_reps' | 'number'; label: string; unit?: string };
type Answer = { summary: string; numericValue?: number; unit?: string; send?: string };

const STOPWATCH_TICK_MS = 100;

/**
 * Evidence Reed asked for when the logs couldn't settle something (M2): a photo to mark up, a
 * quick test, a choice. Open, it asks and always offers a way out; settled, it collapses to a
 * one-line receipt. Reads the probe live, so it is right a week later too.
 */
export function ProbeCard({ actions, probeId }: { actions: ReedWidgetActions; probeId: Id<'reedProbes'> }) {
  const probe = useQuery(api.reedProbes.getById, { probeId });
  if (!probe) return null;
  if (probe.status !== 'open') return <ProbeReceipt answered={probe.status === 'answered'} summary={probe.responseSummary ?? 'Skipped'} />;
  return <OpenProbe actions={actions} probe={probe} />;
}

function ProbeReceipt({ answered, summary }: { answered: boolean; summary: string }) {
  const { theme } = useReedTheme();
  return (
    <View accessibilityLabel={answered ? `Answered: ${summary}` : summary} style={[styles.receipt, { gap: theme.spacing.xs }]}>
      <Ionicons color={String(theme.colors.inkMuted)} name={answered ? 'checkmark-circle-outline' : 'remove-circle-outline'} size={16} />
      <ReedText numberOfLines={2} style={styles.shrink} tone="secondary" variant="caption">{summary}</ReedText>
    </View>
  );
}

type OpenProbeRow = {
  probeId: Id<'reedProbes'>;
  kind: 'camera_markup' | 'quick_test' | 'choices' | 'screenshot_import' | 'map_link';
  prompt: string;
  why: string | null;
  options: string[] | null;
  testSpec: TestSpec | null;
};

function OpenProbe({ actions, probe }: { actions: ReedWidgetActions; probe: OpenProbeRow }) {
  const { theme } = useReedTheme();
  const answerProbe = useMutation(api.reedProbes.answerProbe);
  const dismissProbe = useMutation(api.reedProbes.dismissProbe);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Records the answer, and sends it to Reed as their next message when it is something to say. */
  async function answer({ send, ...value }: Answer) {
    if (busy) return;
    setError(null);
    if (send && actions.sendReply && !actions.sendReply(send)) {
      setError('Reed is still replying. Try again in a moment.');
      return;
    }
    setBusy(true);
    try {
      await answerProbe({ probeId: probe.probeId, ...value });
      haptics.saved();
    } catch {
      haptics.warning();
      setError('That didn\'t save. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function dismiss(reason: string) {
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      await dismissProbe({ probeId: probe.probeId, reason });
      haptics.selection();
    } catch {
      haptics.warning();
      setError('That didn\'t save. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <WidgetCard origin={probe.why ?? undefined}>
      <View style={{ gap: theme.spacing.sm }}>
        <ReedText variant="bodyStrong">{probe.prompt}</ReedText>
        <ProbeControls actions={actions} answer={answer} busy={busy} dismiss={dismiss} probe={probe} />
        {error ? <ReedText accessibilityRole="alert" tone="danger" variant="caption">{error}</ReedText> : null}
        <TextAction disabled={busy} label="Skip" onPress={() => void dismiss('Skipped')} />
      </View>
    </WidgetCard>
  );
}

function ProbeControls({ actions, answer, busy, dismiss, probe }: { actions: ReedWidgetActions; answer: (value: Answer) => Promise<void>; busy: boolean; dismiss: (reason: string) => Promise<void>; probe: OpenProbeRow }) {
  const { theme } = useReedTheme();
  const answerInChat = <TextAction disabled={busy} label="Answer in chat instead" onPress={() => void dismiss('Answered in chat')} />;

  switch (probe.kind) {
    case 'choices':
      return (
        <View style={[styles.wrapRow, { gap: theme.spacing.xs }]}>
          {(probe.options ?? []).map(option => (
            <ReplyChip disabled={busy} key={option} label={option} onPress={() => void answer({ summary: option, send: option })} />
          ))}
        </View>
      );
    case 'quick_test':
      return probe.testSpec?.mode === 'timed_hold'
        ? <HoldTimer busy={busy} label={probe.testSpec.label} onSave={seconds => answer({ summary: `${probe.testSpec!.label}: ${seconds} s`, numericValue: seconds, unit: 's', send: `${probe.testSpec!.label}: ${seconds} s` })} />
        : probe.testSpec ? <NumberTest busy={busy} onSave={value => answer({ summary: numberSummary(probe.testSpec!, value), numericValue: value, ...(probe.testSpec!.unit ? { unit: probe.testSpec!.unit } : {}), send: numberSummary(probe.testSpec!, value) })} spec={probe.testSpec} /> : answerInChat;
    case 'camera_markup': {
      // The camera is native only; on web they choose a photo or answer in words.
      const canUseCamera = Platform.OS !== 'web' && Boolean(actions.openCamera);
      return (
        <View style={{ gap: theme.spacing.xs }}>
          <View style={[styles.wrapRow, { gap: theme.spacing.sm }]}>
            {canUseCamera ? <ReedButton disabled={busy} hapticTap label="Take photo" onPress={() => actions.openCamera?.()} variant="soft" /> : null}
            {actions.openPhotoLibrary ? <ReedButton disabled={busy} hapticTap label="Choose photo" onPress={() => actions.openPhotoLibrary?.()} variant={canUseCamera ? 'quiet' : 'soft'} /> : null}
          </View>
          {answerInChat}
        </View>
      );
    }
    case 'screenshot_import':
      return (
        <View style={{ gap: theme.spacing.xs }}>
          {actions.openPhotoLibrary ? (
            <View style={styles.wrapRow}>
              <ReedButton disabled={busy} hapticTap label="Choose screenshot" onPress={() => actions.openPhotoLibrary?.()} variant="soft" />
            </View>
          ) : null}
          {answerInChat}
        </View>
      );
    case 'map_link':
      return actions.openMap ? (
        <View style={styles.wrapRow}>
          <ReedButton
            disabled={busy}
            hapticTap
            label="Open your Map"
            onPress={() => { actions.openMap?.(); void answer({ summary: 'Opened your Map' }); }}
            variant="soft"
          />
        </View>
      ) : answerInChat;
    default:
      return answerInChat;
  }
}

function numberSummary(spec: TestSpec, value: number) {
  const unit = spec.unit ?? (spec.mode === 'max_reps' ? 'reps' : '');
  return `${spec.label}: ${value}${unit ? ` ${unit}` : ''}`;
}

/** A plain Start / Stop / Reset stopwatch for a timed hold. */
function HoldTimer({ busy, label, onSave }: { busy: boolean; label: string; onSave: (seconds: number) => Promise<void> }) {
  const { theme } = useReedTheme();
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [banked, setBanked] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (startedAt === null) return;
    const timer = setInterval(() => setNow(Date.now()), STOPWATCH_TICK_MS);
    return () => clearInterval(timer);
  }, [startedAt]);

  const elapsedMs = banked + (startedAt === null ? 0 : Math.max(0, now - startedAt));
  const seconds = Math.round(elapsedMs / 100) / 10;
  const running = startedAt !== null;

  function toggle() {
    const at = Date.now();
    if (running) {
      setBanked(banked + (at - startedAt));
      setStartedAt(null);
      haptics.light();
    } else {
      setStartedAt(at);
      setNow(at);
      haptics.light();
    }
  }

  function reset() {
    setStartedAt(null);
    setBanked(0);
  }

  return (
    <View style={{ gap: theme.spacing.sm }}>
      <View accessibilityLabel={`${label}: ${seconds} seconds`} accessibilityLiveRegion="polite" style={styles.clock}>
        <ReedText variant="stat">{formatClock(elapsedMs)}</ReedText>
      </View>
      <View style={[styles.wrapRow, { gap: theme.spacing.sm }]}>
        <ReedButton disabled={busy} hapticTap label={running ? 'Stop' : elapsedMs > 0 ? 'Resume' : 'Start'} onPress={toggle} variant="soft" />
        {!running && elapsedMs > 0 ? (
          <>
            <ReedButton disabled={busy} hapticTap label={busy ? 'Saving…' : 'Save & send'} onPress={() => void onSave(seconds)} variant="soft" />
            <ReedButton disabled={busy} label="Reset" onPress={reset} variant="quiet" />
          </>
        ) : null}
      </View>
    </View>
  );
}

function formatClock(ms: number) {
  const tenths = Math.floor(ms / 100);
  const minutes = Math.floor(tenths / 600);
  const seconds = Math.floor((tenths % 600) / 10);
  return `${minutes}:${String(seconds).padStart(2, '0')}.${tenths % 10}`;
}

/** Max reps or one number, typed in. */
function NumberTest({ busy, onSave, spec }: { busy: boolean; onSave: (value: number) => Promise<void>; spec: TestSpec }) {
  const { theme } = useReedTheme();
  const [text, setText] = useState('');
  const value = Number(text.replace(',', '.'));
  const valid = text.trim() !== '' && Number.isFinite(value) && value >= 0 && (spec.mode !== 'max_reps' || Number.isInteger(value));
  const unit = spec.unit ?? (spec.mode === 'max_reps' ? 'reps' : '');

  return (
    <View style={[styles.numberRow, { gap: theme.spacing.sm }]}>
      <View style={[styles.numberBox, { backgroundColor: theme.colors.canvas, borderColor: theme.colors.lineStrong, borderRadius: theme.radii.md }]}>
        <TextInput
          accessibilityLabel={spec.label}
          inputMode={spec.mode === 'max_reps' ? 'numeric' : 'decimal'}
          keyboardType={spec.mode === 'max_reps' ? 'number-pad' : 'decimal-pad'}
          maxLength={6}
          onChangeText={setText}
          placeholder="0"
          placeholderTextColor={String(theme.colors.inkMuted)}
          style={[styles.numberInput, { color: theme.colors.ink, fontFamily: theme.typography.body.fontFamily }, bareInputStyle]}
          value={text}
        />
      </View>
      {unit ? <ReedText tone="secondary" variant="body">{unit}</ReedText> : null}
      <ReedButton disabled={busy || !valid} hapticTap label={busy ? 'Saving…' : 'Save & send'} onPress={() => void onSave(value)} variant="soft" />
    </View>
  );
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

const styles = StyleSheet.create({
  clock: {
    // Android ignores tabular figures in Figtree; a fixed width keeps the row from jumping.
    width: 132,
  },
  numberBox: {
    borderWidth: 1,
    minHeight: 40,
    minWidth: 0,
    paddingHorizontal: 8,
  },
  numberInput: {
    fontSize: 16,
    minWidth: 0,
    paddingVertical: 8,
    textAlign: 'center',
    width: 72,
  },
  numberRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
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
    minHeight: 40,
    justifyContent: 'center',
    paddingVertical: 6,
  },
  wrapRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
});
