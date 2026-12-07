import { useEffect, useRef, useState } from 'react';
import { Platform, TextInput, View, type TextInputInstance } from 'react-native';
import { useMutation } from 'convex/react';
import Ionicons from '@expo/vector-icons/Ionicons';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { HapticPressable } from '@/components/ui/haptic-pressable';
import { ReedSheetTextInput } from '@/components/ui/reed-sheet-input';
import { ReedText } from '@/components/ui/reed-text';
import { bareInputStyle } from '@/components/ui/focus';
import { useReedTheme } from '@/design/provider';
import { getTapScaleStyle } from '@/design/motion';
import { reedMessageActionMetrics as metrics } from '@/design/system';
import * as haptics from '@/design/haptics';
import { useUserOperation } from '@/lib/use-user-operation';

// "Off" on a Reed reply: one tap saves the turn as an eval case (convex/reedEvalFlags.ts); the
// correction is optional and can be added or changed later from the same control.

const NOTE_MAX_CHARS = 1_000;

export type OffFlag = { note: string | null };

/** Local, optimistic state for one reply's flag; the thread's flag list is the source of truth. */
export function useOffFlag(messageId: string | undefined, offFlag: OffFlag | undefined) {
  const [flagged, setFlagged] = useState(Boolean(offFlag));
  const [note, setNote] = useState(offFlag?.note ?? null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  // The last note sent, so a blur followed by Save does not send it twice.
  const sentNote = useRef(offFlag?.note ?? '');
  // Read by the input's blur handler, which can run from a stale render while the editor unmounts
  // after Remove; it must not send a note that would flag the reply again.
  const flaggedRef = useRef(Boolean(offFlag));
  const flag = useMutation(api.reedEvalFlags.flagMessage);
  const unflag = useMutation(api.reedEvalFlags.unflagMessage);
  // Separate operations: a note save must not be dropped while the first flag is still in flight.
  // Convex runs one client's mutations in the order they were sent.
  const flagOp = useUserOperation('reed.message_flag_off', 'Could not mark this reply. Try again.');
  const noteOp = useUserOperation('reed.message_flag_note', 'Could not save the note. Try again.');
  const removeOp = useUserOperation('reed.message_unflag_off', 'Could not remove the mark. Try again.');

  const [previous, setPrevious] = useState({ messageId, offFlag });
  if (previous.messageId !== messageId || previous.offFlag?.note !== offFlag?.note || Boolean(previous.offFlag) !== Boolean(offFlag)) {
    setPrevious({ messageId, offFlag });
    setFlagged(Boolean(offFlag));
    setNote(offFlag?.note ?? null);
    if (!offFlag && previous.offFlag) setEditing(false);
  }
  useEffect(() => {
    flaggedRef.current = flagged;
    if (!editing) sentNote.current = note ?? '';
  }, [editing, flagged, note]);

  const id = messageId as Id<'reedMessages'> | undefined;

  async function markOff() {
    if (!id) return;
    flaggedRef.current = true;
    setFlagged(true);
    setDraft(note ?? '');
    setEditing(true);
    const result = await flagOp.run(() => flag({ assistantMessageId: id }));
    if (result.status === 'error') {
      flaggedRef.current = false;
      setFlagged(false);
      setEditing(false);
      haptics.warning();
    }
  }

  /** Sends the draft if it changed. Keeps the editor as it is. */
  async function persistDraft() {
    if (!id || !flaggedRef.current) return;
    const next = draft.trim().slice(0, NOTE_MAX_CHARS);
    if (next === sentNote.current) return;
    const before = sentNote.current;
    sentNote.current = next;
    setNote(next || null);
    const result = await noteOp.run(() => flag({ assistantMessageId: id, note: next }));
    if (result.status === 'error') {
      sentNote.current = before;
      setNote(before || null);
      setEditing(true);
      haptics.warning();
    }
  }

  function toggle() {
    if (!flagged) {
      void markOff();
      return;
    }
    if (editing) {
      setEditing(false);
      void persistDraft();
    } else {
      setDraft(note ?? '');
      setEditing(true);
    }
  }

  function save() {
    haptics.saved();
    setEditing(false);
    void persistDraft();
  }

  async function remove() {
    if (!id) return;
    const before = { note, draft };
    flaggedRef.current = false;
    setFlagged(false);
    setEditing(false);
    setNote(null);
    sentNote.current = '';
    const result = await removeOp.run(() => unflag({ assistantMessageId: id }));
    if (result.status === 'error') {
      flaggedRef.current = true;
      setFlagged(true);
      setNote(before.note);
      sentNote.current = before.note ?? '';
      haptics.warning();
    }
  }

  return {
    available: Boolean(id),
    flagged,
    note,
    editing,
    draft,
    setDraft,
    toggle,
    save,
    remove,
    persistDraft,
    errorMessage: flagOp.errorMessage ?? noteOp.errorMessage ?? removeOp.errorMessage,
  };
}

type OffFlagState = ReturnType<typeof useOffFlag>;

/** Sits in the reply's action row beside React and Copy. */
export function OffFlagButton({ state }: { state: OffFlagState }) {
  const { theme } = useReedTheme();
  const color = String(state.flagged ? theme.colors.accentInk : theme.colors.inkMuted);
  return (
    <HapticPressable
      accessibilityRole="button"
      accessibilityLabel={state.flagged ? `Marked off${state.note ? `: ${state.note}` : ''}` : 'Mark reply as off'}
      accessibilityHint={state.flagged ? 'Edits the note or removes the mark.' : 'Saves this reply as an eval case.'}
      accessibilityState={{ selected: state.flagged, expanded: state.editing }}
      onPress={state.toggle}
      style={({ pressed }) => [{ minHeight: metrics.targetSize, justifyContent: 'center' }, getTapScaleStyle(pressed)]}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: theme.spacing.xxs,
          paddingHorizontal: theme.spacing.xs,
          paddingVertical: theme.spacing.xxs,
          borderRadius: theme.radii.pill,
          backgroundColor: state.flagged ? theme.colors.accentSoft : undefined,
        }}
      >
        <Ionicons name={state.flagged ? 'flag' : 'flag-outline'} size={14} color={color} />
        <ReedText variant="caption" style={{ color }}>
          {state.flagged ? 'Flagged off' : 'Off'}
        </ReedText>
      </View>
    </HapticPressable>
  );
}

const NOTE_LINE_HEIGHT = 22;
const NOTE_VERTICAL_PADDING = 10;
const NOTE_MIN_INPUT_HEIGHT = NOTE_LINE_HEIGHT + NOTE_VERTICAL_PADDING * 2;
const NOTE_MAX_INPUT_HEIGHT = NOTE_LINE_HEIGHT * 3 + NOTE_VERTICAL_PADDING * 2;

/** Compact note box under the action row for the optional correction. The flag is already saved. */
export function OffFlagEditor({ state, inSheet }: { state: OffFlagState; inSheet: boolean }) {
  const { theme } = useReedTheme();
  const [focused, setFocused] = useState(false);
  const [contentHeight, setContentHeight] = useState(NOTE_MIN_INPUT_HEIGHT);
  const input = useRef<TextInputInstance>(null);
  const Input = inSheet ? ReedSheetTextInput : TextInput;
  const webHeight = Math.max(NOTE_MIN_INPUT_HEIGHT, Math.min(NOTE_MAX_INPUT_HEIGHT, state.draft ? contentHeight : NOTE_MIN_INPUT_HEIGHT));
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: theme.spacing.xxs }}>
      <View
        style={{
          flex: 1,
          minWidth: 0,
          minHeight: metrics.targetSize,
          justifyContent: 'center',
          paddingHorizontal: theme.spacing.sm,
          borderRadius: theme.radii.md,
          borderWidth: 1,
          borderColor: focused ? theme.colors.accent : theme.colors.lineStrong,
          backgroundColor: theme.colors.surface,
        }}
      >
        <Input
          ref={input}
          accessibilityLabel="What was off about this reply"
          placeholder="What was off? (optional)"
          placeholderTextColor={String(theme.colors.inkMuted)}
          value={state.draft}
          onChangeText={next => {
            if (!next) setContentHeight(NOTE_MIN_INPUT_HEIGHT);
            state.setDraft(next);
          }}
          onContentSizeChange={event => {
            const next = Math.ceil(event.nativeEvent.contentSize.height);
            if (Number.isFinite(next) && next > 0) setContentHeight(next);
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            void state.persistDraft();
          }}
          onSubmitEditing={state.save}
          multiline
          numberOfLines={1}
          submitBehavior="blurAndSubmit"
          maxLength={NOTE_MAX_CHARS}
          returnKeyType="done"
          autoCapitalize="sentences"
          // 16px keeps iPhone Safari from zooming the page when the field takes focus.
          style={[
            {
              color: theme.colors.ink,
              fontFamily: theme.typography.body.fontFamily,
              fontSize: 16,
              lineHeight: NOTE_LINE_HEIGHT,
              minHeight: NOTE_MIN_INPUT_HEIGHT,
              maxHeight: NOTE_MAX_INPUT_HEIGHT,
              paddingVertical: NOTE_VERTICAL_PADDING,
              minWidth: 0,
              ...(Platform.OS === 'web' ? { height: webHeight } : {}),
            },
            bareInputStyle,
          ]}
        />
      </View>
      <HapticPressable
        feedback={false}
        accessibilityRole="button"
        accessibilityLabel="Save note"
        onPress={() => {
          input.current?.blur();
          state.save();
        }}
        style={({ pressed }) => [{ minWidth: metrics.targetSize, minHeight: metrics.targetSize, alignItems: 'center', justifyContent: 'center', paddingHorizontal: theme.spacing.xs }, getTapScaleStyle(pressed)]}
      >
        <ReedText variant="bodyStrong" style={{ color: theme.colors.accentInk }}>Save</ReedText>
      </HapticPressable>
      <HapticPressable
        accessibilityRole="button"
        accessibilityLabel="Remove off mark"
        accessibilityHint="This reply will no longer be an eval case."
        onPress={() => void state.remove()}
        style={({ pressed }) => [{ width: metrics.targetSize, minHeight: metrics.targetSize, alignItems: 'center', justifyContent: 'center' }, getTapScaleStyle(pressed)]}
      >
        <Ionicons name="trash-outline" size={16} color={String(theme.colors.inkMuted)} />
      </HapticPressable>
    </View>
  );
}
