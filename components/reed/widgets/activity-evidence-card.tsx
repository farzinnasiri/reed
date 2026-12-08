import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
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
import { WidgetCard } from './widget-card';

type PerceivedLoad = 'light' | 'moderate' | 'hard';
const LOADS: Array<{ value: PerceivedLoad; label: string }> = [
  { value: 'light', label: 'Light' },
  { value: 'moderate', label: 'Moderate' },
  { value: 'hard', label: 'Hard' },
];

type EvidenceRow = {
  evidenceId: Id<'evidence'>;
  title: string;
  summary: string;
  observedAt: number;
  durationMinutes: number | null;
  perceivedLoad: PerceivedLoad;
  bodyRegions: string[];
  status: 'active' | 'corrected' | 'removed';
  correctedNote: string | null;
};

function formatDay(timestamp: number) {
  return new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(timestamp));
}

function formatDuration(minutes: number | null) {
  if (!minutes || minutes <= 0) return null;
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rem = minutes % 60;
  return rem ? `${hours}h ${rem}m` : `${hours}h`;
}

function formatRegion(region: string) {
  return region.replace(/_/g, ' ');
}

function loadLabel(load: PerceivedLoad) {
  return load === 'light' ? 'Light' : load === 'hard' ? 'Hard' : 'Moderate';
}

/**
 * Correctable inline receipt for non-gym activities Reed logged from chat
 * (e.g. wakeboarding, salsa, BJJ). Lets the person tweak load, duration, or remove in one tap.
 */
export function ActivityEvidenceCard({ evidenceIds }: { evidenceIds: Array<Id<'evidence'>> }) {
  const { theme } = useReedTheme();
  const rows = useQuery(api.evidence.getByIds, evidenceIds.length ? { evidenceIds } : 'skip');

  if (!rows || !rows.length) return null;

  return (
    <View style={{ gap: theme.spacing.sm }}>
      {rows.map(row => (
        <ActivityEvidenceItem key={row.evidenceId} row={row} />
      ))}
    </View>
  );
}

function ActivityEvidenceItem({ row }: { row: EvidenceRow }) {
  const { theme } = useReedTheme();
  const updateEvidence = useMutation(api.evidence.updateEvidence);
  const removeEvidence = useMutation(api.evidence.removeEvidence);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(row.title);
  const [load, setLoad] = useState<PerceivedLoad>(row.perceivedLoad);
  const [minutesText, setMinutesText] = useState(row.durationMinutes ? String(row.durationMinutes) : '');
  const [note, setNote] = useState(row.correctedNote ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (row.status === 'removed') {
    return (
      <WidgetCard>
        <View style={styles.removedRow}>
          <Ionicons color={String(theme.colors.inkMuted)} name="close-circle-outline" size={16} />
          <ReedText tone="muted" variant="caption">Removed {row.title} from your history</ReedText>
        </View>
      </WidgetCard>
    );
  }

  function startEditing() {
    setTitle(row.title);
    setLoad(row.perceivedLoad);
    setMinutesText(row.durationMinutes ? String(row.durationMinutes) : '');
    setNote(row.correctedNote ?? '');
    setError(null);
    setEditing(true);
  }

  async function save() {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError('Give it a short name.');
      return;
    }
    const rawMinutes = minutesText.trim();
    const parsedMinutes = rawMinutes === '' ? null : Number(rawMinutes);
    if (parsedMinutes !== null && (!Number.isFinite(parsedMinutes) || parsedMinutes <= 0)) {
      setError('Enter minutes as a positive number, or leave blank.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await updateEvidence({
        evidenceId: row.evidenceId,
        title: cleanTitle,
        perceivedLoad: load,
        durationMinutes: parsedMinutes,
        note: note.trim(),
      });
      haptics.saved();
      setEditing(false);
    } catch {
      haptics.warning();
      setError('Could not save changes. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await removeEvidence({ evidenceId: row.evidenceId });
      haptics.selection();
    } catch {
      haptics.warning();
      setError('Could not remove. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const metaParts = [
    formatDuration(row.durationMinutes),
    loadLabel(row.perceivedLoad),
    row.bodyRegions.length ? row.bodyRegions.slice(0, 3).map(formatRegion).join(', ') : null,
  ].filter(Boolean);

  return (
    <WidgetCard
      meta={formatDay(row.observedAt)}
      origin={row.status === 'corrected' ? 'Logged from chat · edited' : 'Logged from chat'}
      title={row.title}
    >
      <View style={{ gap: theme.spacing.sm }}>
        {metaParts.length ? (
          <ReedText tone="secondary" variant="caption">{metaParts.join(' · ')}</ReedText>
        ) : null}
        {row.correctedNote ? (
          <ReedText tone="muted" variant="caption">{row.correctedNote}</ReedText>
        ) : null}

        {editing ? (
          <View style={{ gap: theme.spacing.sm, marginTop: theme.spacing.xxs }}>
            <View style={[styles.inputBox, { borderColor: theme.colors.lineStrong, backgroundColor: theme.colors.canvas, borderRadius: theme.radii.md }]}>
              <TextInput
                accessibilityLabel="Activity name"
                maxLength={60}
                onChangeText={setTitle}
                placeholder="Activity name"
                placeholderTextColor={String(theme.colors.inkMuted)}
                style={[styles.input, { color: theme.colors.ink, fontFamily: theme.typography.body.fontFamily }, bareInputStyle]}
                value={title}
              />
            </View>

            <View style={styles.editRow}>
              <View style={[styles.minutesWrap, { borderColor: theme.colors.lineStrong, backgroundColor: theme.colors.canvas, borderRadius: theme.radii.md }]}>
                <TextInput
                  accessibilityLabel="Duration in minutes"
                  keyboardType="number-pad"
                  maxLength={4}
                  onChangeText={setMinutesText}
                  placeholder="Min"
                  placeholderTextColor={String(theme.colors.inkMuted)}
                  style={[styles.minutesInput, { color: theme.colors.ink, fontFamily: theme.typography.body.fontFamily }, bareInputStyle]}
                  value={minutesText}
                />
              </View>
              <View style={styles.loadPills}>
                {LOADS.map(option => {
                  const selected = load === option.value;
                  return (
                    <HapticPressable
                      key={option.value}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() => setLoad(option.value)}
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
            </View>

            <View style={[styles.inputBox, { borderColor: theme.colors.lineStrong, backgroundColor: theme.colors.canvas, borderRadius: theme.radii.md }]}>
              <TextInput
                accessibilityLabel="Correction note"
                maxLength={300}
                onChangeText={setNote}
                placeholder="Add a quick note (optional)"
                placeholderTextColor={String(theme.colors.inkMuted)}
                style={[styles.input, { color: theme.colors.ink, fontFamily: theme.typography.body.fontFamily }, bareInputStyle]}
                value={note}
              />
            </View>

            <View style={styles.actionsRow}>
              <ReedButton disabled={busy} hapticTap label={busy ? 'Saving…' : 'Save'} onPress={() => void save()} variant="soft" />
              <HapticPressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => setEditing(false)}
                style={({ pressed }) => [styles.textAction, getTapScaleStyle(pressed)]}
              >
                <ReedText tone="muted" variant="caption">Cancel</ReedText>
              </HapticPressable>
            </View>
          </View>
        ) : (
          <View style={styles.actionsRow}>
            <HapticPressable
              accessibilityRole="button"
              accessibilityLabel={`Edit ${row.title}`}
              disabled={busy}
              onPress={startEditing}
              style={({ pressed }) => [styles.textAction, getTapScaleStyle(pressed)]}
            >
              <Ionicons color={String(theme.colors.inkSecondary)} name="pencil-outline" size={14} />
              <ReedText tone="secondary" variant="caption">Edit</ReedText>
            </HapticPressable>
            <HapticPressable
              accessibilityRole="button"
              accessibilityLabel={`Remove ${row.title}`}
              disabled={busy}
              onPress={() => void remove()}
              style={({ pressed }) => [styles.textAction, getTapScaleStyle(pressed)]}
            >
              <Ionicons color={String(theme.colors.inkMuted)} name="trash-outline" size={14} />
              <ReedText tone="muted" variant="caption">Remove</ReedText>
            </HapticPressable>
          </View>
        )}

        {error ? <ReedText accessibilityRole="alert" tone="danger" variant="caption">{error}</ReedText> : null}
      </View>
    </WidgetCard>
  );
}

const styles = StyleSheet.create({
  actionsRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 16,
    marginTop: 2,
  },
  editRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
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
  loadPills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  minutesInput: {
    fontSize: 16,
    minWidth: 0,
    paddingVertical: 8,
    textAlign: 'center',
    width: 64,
  },
  minutesWrap: {
    borderWidth: 1,
    minHeight: 40,
    minWidth: 0,
    paddingHorizontal: 8,
  },
  pill: {
    borderWidth: 1,
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  removedRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  textAction: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
    minHeight: 40,
    paddingVertical: 6,
  },
});
