import { HapticPressable } from '@/components/ui/haptic-pressable';
import { ReedSheetTextInput } from '@/components/ui/reed-sheet-input';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Image, Keyboard, LayoutAnimation, Platform, Pressable, ScrollView, TextInput, View, useWindowDimensions, type GestureResponderEvent, type TextInputInstance, type ViewInstance, type ViewStyle } from 'react-native';
import Animated, { interpolateColor, useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import { ReedText } from '@/components/ui/reed-text';
import { FloatingGlassBackdrop, useFloatingGlass } from '@/components/ui/floating-glass';
import * as haptics from '@/design/haptics';
import { getTapScaleStyle, reedMotion, reedReanimatedEasing, reedSprings } from '@/design/motion';
import { useReedTheme } from '@/design/provider';
import { reedComposerMetrics as metrics, withColorAlpha } from '@/design/system';
import { useReedReducedMotion } from '@/design/use-reed-reduced-motion';
import { isDictationSupported } from '@/lib/speech/dictation-support';
import { restoreHiddenComposerAncestors, useComposerFocusRetention } from './use-composer-focus-retention';
import { styles } from './reed.styles';
import type { ReedDraftAttachment, VoiceComposerState } from './reed.types';
import { ComposerHalo } from './presence/composer-halo';
import { ActionGlyph, FOLD_TIMER_WIDTH, FoldStrokes, KeyboardGlyph, PendingRing, useFoldGeometry } from './voice-fold';
import { useReplyMode } from './use-reply-mode';
import { useQuoteChooser, useQuoteTarget } from './quote-target';
import { QuoteView } from './thread/quote-view';

import { composerTextHeight } from './composer-layout';
import type { ComposerLayout } from './use-composer-layout';

export type ComposerMenuAnchor = { x: number; y: number; width: number; height: number };

type ReedComposerProps = {
  layout: ComposerLayout;
  reference?: { label: string; remove: () => void };
  maxCardHeight?: number;
  attachments: { items: ReedDraftAttachment[]; preparing: boolean; error: string | null; remove: (id: string) => void };
  draft: { seed: { revision: number; text: string }; change: (text: string) => void; send: (text: string) => boolean };
  interaction: { focused: boolean; menuOpen: boolean; sheet?: boolean; focus: (focused: boolean) => void; openMenu: (anchor: ComposerMenuAnchor) => void };
  inputRef: RefObject<TextInputInstance | null>;
  voice: { state: VoiceComposerState; start: () => void; stop: () => void; retry: () => void; retryClip?: (id: string) => void; discard?: (id: string) => void; retryStorage?: () => void; retryUnresolved?: () => void };
};

/** Retain the editor when a web control receives a pointer press. */
export function retainComposerFocus(event: GestureResponderEvent) {
  if (Platform.OS === 'web') event.preventDefault();
}

export function ReedComposer({ reference, attachments, draft, interaction, inputRef, voice, layout, maxCardHeight = Infinity }: ReedComposerProps) {
  const { theme } = useReedTheme();
  const Input = interaction.sheet ? ReedSheetTextInput : TextInput;
  const reduced = useReedReducedMotion();
  // Home's floating composer sits on glass; the sheet copy stays on the sheet's solid surface.
  const glass = useFloatingGlass() && !interaction.sheet;
  const { fontScale } = useWindowDimensions();
  const lineHeight = metrics.inputLineHeight * fontScale;
  const text = draft.seed.text;
  const [contentHeight, setContentHeight] = useState(lineHeight);
  const savedSelection = useRef<{ start: number; end: number } | null>(null);
  const resumePending = useRef(false);
  const plusRef = useRef<ViewInstance>(null);
  const cardRef = useRef<ViewInstance>(null);
  const [cardSize, setCardSize] = useState({ width: 0, height: 0 });
  useComposerFocusRetention(cardRef);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [extrasHeight, setExtrasHeight] = useState(0);
  const quoteTarget = useQuoteTarget();
  const quoteChooser = useQuoteChooser();
  // Choosing a message to answer opens the keyboard, as in any messenger.
  const quoting = quoteTarget?.messageId;
  useEffect(() => {
    if (quoting) inputRef.current?.focus();
  }, [inputRef, quoting]);
  const rim = useSharedValue(0);
  const focusLight = useSharedValue(0);
  const collapseScheduled = useRef(false);
  const voiceRim = useSharedValue(0);
  const plus = useSharedValue(0);
  const geometry = useFoldGeometry();
  const [row, setRow] = useState({ width: 0, height: 0 });
  const clearAccent = withColorAlpha(String(theme.colors.accent), 0);
  // Web has no on-device recognizer, so it renders no mic and no voice fold.
  const dictation = isDictationSupported();
  // Fold: capture takes the field; the keyboard control brings the draft back beside a compact wave.
  const capturing = voice.state.capture === 'starting' || voice.state.capture === 'recording';
  const { mode, setTypingWhileCapturing } = layout;
  const fullWave = mode === 'recording';
  const jobs = voice.state.jobs ?? [];
  const failedJobs = jobs.filter(job => job.status === 'failed' || job.status === 'overflow');
  const unresolved = failedJobs.length > 0 || !!voice.state.storageError;
  const pending = jobs.length > failedJobs.length;
  const readyAttachments = attachments.items.some(item => item.status === 'ready');
  const hasPayload = text.trim().length > 0 || readyAttachments;
  // Saving a keystroke briefly blocks too; Send only looks held for voice that is still unresolved.
  const held = jobs.length > 0 || !!voice.state.storageError || voice.state.loaded === false || voice.state.capture === 'finalizing';
  const showAction = capturing || hasPayload;
  // Focus gets the full editor. A resting draft is a separate one-line preview.
  // Keep this same TextInput mounted through every layout so native selection survives.
  const expanded = mode === 'editing';
  const restingDraft = mode === 'draft';
  const hasExtras = Boolean(reference || quoteTarget) || (!restingDraft && attachments.items.length > 0) || Boolean(attachments.error);
  const previewHeight = Math.max(metrics.control, lineHeight);
  const inset = expanded ? metrics.inputInset : 0;
  // Budget the card chrome separately: it must not feed the current text height back into its cap.
  const cardChrome = styles.composerCard.paddingTop + styles.composerCard.paddingBottom + styles.composerCard.borderWidth * 2;
  const textBudget = maxCardHeight - (hasExtras ? extrasHeight + 6 : 0) - cardChrome - (expanded ? metrics.control + theme.spacing.xs : 0);
  const { height: inputHeight, maximum: maxHeight } = composerTextHeight({
    text: fullWave ? '' : text, measuredHeight: contentHeight, lineHeight, inset,
    maxLines: fullWave ? 1 : metrics.inputMaxLines, budget: textBudget,
  });
  // Native Fabric measures multiline text intrinsically. A fixed height blocks relayout on wraps,
  // which in turn prevents onContentSizeChange from growing that same fixed height.
  const nativeMinimum = Math.min(maxHeight, (fullWave ? 1 : text.split('\n').length) * lineHeight + inset * 2);
  const radius = expanded ? metrics.multilineRadius : metrics.radius;
  const utilityPosition: ViewStyle = expanded ? { position: 'absolute', bottom: 0, left: 0 } : {};
  const micPosition: ViewStyle = expanded ? { position: 'absolute', bottom: 0, right: showAction ? metrics.control + styles.composerInputRow.gap : 0 } : {};
  const actionPosition: ViewStyle = expanded ? { position: 'absolute', bottom: 0, right: 0 } : {};
  const tone = !capturing ? 'idle' : voice.state.warning === 'ending' ? 'ending' : 'recording';
  const voiceColor = unresolved && !capturing ? withColorAlpha(String(theme.colors.dataWarm), 0.55) : withColorAlpha(String(theme.colors.accentInk), 0.42);

  useLayoutEffect(() => {
    if (!expanded || !resumePending.current) return;
    resumePending.current = false;
    const input = inputRef.current;
    if (!input) return;
    const selection = savedSelection.current;
    input.focus();
    if (!selection) return;
    const start = Math.min(selection.start, text.length), end = Math.min(selection.end, text.length);
    // Restore only when reopening the preview, never control selection during ordinary typing.
    if (Platform.OS === 'web') {
      (input as unknown as HTMLTextAreaElement).setSelectionRange(start, end);
    } else {
      input.setSelection(start, end);
    }
  }, [expanded, inputRef, text.length]);
  useEffect(() => {
    rim.set(withTiming(interaction.focused ? (hasPayload ? metrics.draftRingAlpha : metrics.focusRingAlpha) : 0, { duration: reedMotion.durations.standard }));
    plus.set(reduced ? (interaction.menuOpen ? 1 : 0) : withSpring(interaction.menuOpen ? 1 : 0, reedSprings.pop));
  }, [hasPayload, interaction.focused, interaction.menuOpen, plus, reduced, rim]);
  useEffect(() => { voiceRim.set(withTiming(capturing || unresolved ? 1 : 0, { duration: reedMotion.durations.standard })); }, [capturing, unresolved, voiceRim]);
  useEffect(() => { if (fullWave) inputRef.current?.blur(); }, [fullWave, inputRef]);
  useEffect(() => {
    if (Platform.OS !== 'ios' || !interaction.focused) return;
    const subscription = Keyboard.addListener('keyboardWillHide', event => {
      focusLight.set(0);
      // Swap the editable surface for its preview before the frame collapses. The real input
      // remains mounted and hidden, so its text never scales with the collapsing card.
      if (!reduced) {
        collapseScheduled.current = true;
        Keyboard.scheduleLayoutAnimation(event);
      }
      interaction.focus(false);
    });
    return () => subscription.remove();
  }, [focusLight, interaction, reduced]);
  // Stroke anchors come from the row's own width. React Native Web reports onLayout only for
  // size changes, so a control that merely shifts sideways would leave its strokes behind.
  const { place } = geometry;
  useEffect(() => {
    if (!row.width) return;
    const control = metrics.control, gap = styles.composerInputRow.gap;
    const actionX = row.width - control;
    const micX = showAction ? actionX - gap - control : actionX;
    place('rowHeight', row.height);
    place('fieldX', control + gap);
    place('micX', micX + control / 2);
    place('rightX', showAction ? actionX - gap : micX + control);
  }, [place, row, showAction]);
  useEffect(() => () => { if (blurTimer.current) clearTimeout(blurTimer.current); }, []);

  function focus() {
    restoreHiddenComposerAncestors(inputRef.current);
    if (blurTimer.current) clearTimeout(blurTimer.current);
    collapseScheduled.current = false;
    focusLight.set(1);
    interaction.focus(true);
  }
  function blur() {
    // A halo must never survive to be resized onto the collapsed card.
    focusLight.set(0);
    if (blurTimer.current) clearTimeout(blurTimer.current);
    if (Platform.OS === 'web') {
      blurTimer.current = setTimeout(() => interaction.focus(false), reedMotion.composer.blurDelayMs);
    } else {
      // Blur can precede keyboardWillHide (or move to another input without hiding the keyboard).
      // Supply a short native frame transition as the fallback; willHide supplies the actual curve.
      if (!collapseScheduled.current && !reduced && interaction.focused) {
        collapseScheduled.current = true;
        LayoutAnimation.configureNext({ duration: reedMotion.composer.editingMs,
          update: { type: 'keyboard' } });
      }
      interaction.focus(false);
    }
  }
  function resumeDraft() {
    resumePending.current = true;
    // The layout commits at full width before the focus command reaches the native editor.
    interaction.focus(true);
  }
  function startVoice() {
    // Voice always takes the whole field first; the keyboard control is the one way back to typing.
    setTypingWhileCapturing(false);
    inputRef.current?.blur();
    haptics.light();
    voice.start();
  }
  function typeWhileCapturing() {
    setTypingWhileCapturing(true);
    inputRef.current?.focus();
  }
  function discardUnresolved() {
    haptics.light();
    failedJobs.forEach(job => voice.discard?.(job.id));
  }
  function retryUnresolved() {
    haptics.light();
    if (voice.retryUnresolved) voice.retryUnresolved();
    else failedJobs.forEach(job => voice.retryClip?.(job.id));
  }
  // A silent clip leaves no failure behind; the placeholder says so for a moment instead.
  const silentClips = voice.state.silentClips ?? 0;
  const [heardNothing, setHeardNothing] = useState(false);
  const [seenSilent, setSeenSilent] = useState(silentClips);
  if (seenSilent !== silentClips) {
    setSeenSilent(silentClips);
    if (silentClips > seenSilent) setHeardNothing(true);
  }
  useEffect(() => {
    if (!heardNothing) return;
    const timer = setTimeout(() => setHeardNothing(false), 3200);
    return () => clearTimeout(timer);
  }, [heardNothing, silentClips]);
  const cardStyle = useAnimatedStyle(() => {
    const focusColor = interpolateColor(rim.get(), [0, 1], [clearAccent, String(theme.colors.accent)]);
    return {
      borderColor: interpolateColor(voiceRim.get(), [0, 1], [focusColor, voiceColor]),
    };
  });
  const haloStyle = useAnimatedStyle(() => ({ opacity: focusLight.get() * rim.get() / (hasPayload ? metrics.draftRingAlpha : metrics.focusRingAlpha) * (hasPayload ? metrics.draftHaloAlpha : metrics.focusHaloAlpha) * (1 - voiceRim.get()) }));
  const plusStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${plus.get() * 45}deg` }] }));
  const utility = fullWave ? 'type' : unresolved && !capturing ? 'recover' : 'menu';

  return (
    <View>
      <Animated.View style={[{ position: 'absolute', top: 0, left: 0, pointerEvents: 'none' }, haloStyle]}><ComposerHalo width={cardSize.width} height={cardSize.height} radius={radius} /></Animated.View>
    <Animated.View
      ref={cardRef}
      onLayout={e => { const { width, height } = e.nativeEvent.layout; setCardSize(current => current.width === width && current.height === height ? current : { width, height }); }}
      style={[styles.composerCard, { backgroundColor: glass ? 'transparent' : theme.colors.surface, borderRadius: radius }, cardStyle]}
    >
      {glass ? <FloatingGlassBackdrop radius={radius} /> : null}
      <View onLayout={e => setExtrasHeight(e.nativeEvent.layout.height)} style={{ gap: 6, display: hasExtras ? 'flex' : 'none', marginBottom: hasExtras ? 6 : 0 }}>
      {reference ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: theme.spacing.xs }}>
          <ReedText variant="caption" tone="accent" numberOfLines={1} style={{ flex: 1 }}>{reference.label}</ReedText>
          <Pressable accessibilityRole="button" accessibilityLabel="Remove progress reference" hitSlop={6} onPress={reference.remove} style={styles.composerControl}>
            <Ionicons name="close" size={18} color={String(theme.colors.inkMuted)} />
          </Pressable>
        </View>
      ) : null}
      {quoteTarget ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.xs, paddingLeft: theme.spacing.xs }}>
          <View style={{ flex: 1, minWidth: 0 }}><QuoteView quote={quoteTarget} lines={1} /></View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Stop replying to this message"
            hitSlop={8}
            onPress={() => quoteChooser?.clear()}
            style={({ pressed }) => [{ width: metrics.control, height: metrics.control, alignItems: 'center', justifyContent: 'center' }, getTapScaleStyle(pressed)]}
          >
            <Ionicons name="close" size={18} color={String(theme.colors.inkMuted)} />
          </Pressable>
        </View>
      ) : null}
      {!restingDraft && attachments.items.length ? <AttachmentTray attachments={attachments.items} onRemoveAttachment={attachments.remove} /> : null}
      {attachments.error ? <ReedText tone="danger" variant="caption">{attachments.error}</ReedText> : null}
      </View>
      <View onLayout={e => { const { width, height } = e.nativeEvent.layout; setRow(current => current.width === width && current.height === height ? current : { width, height }); }} style={[styles.composerInputRow, expanded && { paddingBottom: metrics.control + theme.spacing.xs }]}>
        <Animated.View style={[styles.composerButtonCluster, utilityPosition]}>
        {utility === 'type' ? (
          <Pressable
            accessibilityHint="Keeps recording while you edit your draft."
            accessibilityLabel="Type while recording"
            accessibilityRole="button"
            hitSlop={4}
            onPressIn={retainComposerFocus}
            onPress={typeWhileCapturing}
            style={({ pressed }) => [styles.composerControl, getTapScaleStyle(pressed)]}
          >
            <KeyboardGlyph color={String(theme.colors.inkMuted)} />
          </Pressable>
        ) : utility === 'recover' ? (
          <>
            <Pressable
              accessibilityHint="Tries again to turn your voice into text. Your typed draft stays."
              accessibilityLabel="Retry voice transcription"
              accessibilityRole="button"
              hitSlop={4}
              onPressIn={retainComposerFocus}
              onPress={retryUnresolved}
              style={({ pressed }) => [styles.composerControl, getTapScaleStyle(pressed)]}
            >
              <Ionicons color={String(theme.colors.dataWarm)} name="refresh" size={20} />
            </Pressable>
            {failedJobs.length ? (
              <Pressable
                accessibilityHint="Removes voice that could not become text. Your typed draft stays."
                accessibilityLabel="Discard unfinished voice"
                accessibilityRole="button"
                hitSlop={4}
                onPressIn={retainComposerFocus}
                onPress={discardUnresolved}
                style={({ pressed }) => [styles.composerControl, getTapScaleStyle(pressed)]}
              >
                <Ionicons color={String(theme.colors.inkMuted)} name="close" size={20} />
              </Pressable>
            ) : null}
          </>
        ) : (
          <Pressable
            accessibilityHint="Opens quick log and photo attachments."
            accessibilityLabel="More actions"
            accessibilityRole="button"
            accessibilityState={{ expanded: interaction.menuOpen }}
            hitSlop={4}
            onPressIn={retainComposerFocus}
            onPress={() => plusRef.current?.measureInWindow((x, _y, width) => cardRef.current?.measureInWindow((_x, y, _width, height) => interaction.openMenu({ x, y, width, height })))}
            ref={plusRef}
            style={({ pressed }) => [styles.composerControl, getTapScaleStyle(pressed)]}
          >
            <Animated.View style={plusStyle}><Ionicons color={String(theme.colors.inkSecondary)} name="add" size={22} /></Animated.View>
          </Pressable>
        )}
        {expanded ? <ReplyModeToggle /> : null}
        </Animated.View>
        <Animated.View
          style={[styles.composerInputFrame, { minHeight: expanded ? 0 : metrics.control, height: restingDraft ? previewHeight : Platform.OS === 'web' ? (expanded ? inputHeight : Math.max(metrics.control, inputHeight)) : undefined }, expanded && { paddingHorizontal: theme.spacing.xs }]}
        >
          {/* One visibility owner. An animated opacity of 1 overrides a resting preview's static 0. */}
          <View
            aria-hidden={fullWave || restingDraft}
            accessibilityElementsHidden={restingDraft || fullWave}
            importantForAccessibility={restingDraft || fullWave ? 'no-hide-descendants' : 'auto'}
            style={[{ width: '100%', minWidth: 0, pointerEvents: fullWave || restingDraft ? 'none' : 'auto' }, (restingDraft || fullWave) && { position: 'absolute', opacity: 0 }]}
          >
            <Input
              accessibilityHint="Type a question about training, recovery, or your next session."
              accessibilityLabel="Message Reed"
              accessibilityState={{ disabled: voice.state.loaded === false }}
              editable={voice.state.loaded !== false}
              tabIndex={restingDraft || fullWave ? -1 : undefined}
              accessible={!restingDraft && !fullWave}
              multiline
              submitBehavior="newline"
              blurOnSubmit={false}
              returnKeyType="default"
              lineBreakModeIOS="wordWrapping"
              lineBreakStrategyIOS="standard"
              onBlur={blur}
              onChangeText={next => { if (!next) setContentHeight(lineHeight); draft.change(next); }}
              onContentSizeChange={event => setContentHeight(Math.ceil(event.nativeEvent.contentSize.height))}
              onFocus={focus}
              onSelectionChange={event => {
                if (interaction.focused && !resumePending.current) savedSelection.current = event.nativeEvent.selection;
              }}
              placeholder={heardNothing ? "Didn't catch any sound" : 'Talk to Reed'}
              placeholderTextColor={String(theme.colors.inkMuted)}
              ref={node => {
                // Gorhom forwards the native input, but its public ref type names the RNGH component factory.
                inputRef.current = node as TextInputInstance | null;
              }}
              // UIKit needs its scrolling behavior for caret reveal, selection dragging and long drafts.
              scrollEnabled
              style={[styles.composerInput, { color: String(theme.colors.ink), fontFamily: theme.typography.body.fontFamily, fontSize: metrics.inputFontSize, height: Platform.OS === 'web' ? inputHeight : undefined, minHeight: nativeMinimum, paddingVertical: inset, lineHeight: metrics.inputLineHeight, maxHeight }]}
              value={text}
            />
          </View>
          {restingDraft ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Continue editing draft"
              accessibilityHint={attachments.items.length ? `Opens your message and ${attachments.items.length} attached photo${attachments.items.length === 1 ? '' : 's'}.` : 'Opens your full message with the keyboard.'}
              onPress={resumeDraft}
              style={{ minWidth: 0, width: '100%', height: previewHeight, justifyContent: 'center' }}
            >
              <ReedText numberOfLines={1} ellipsizeMode="tail" style={{ fontSize: metrics.inputFontSize, lineHeight: metrics.inputLineHeight }}>
                {text.replace(/\s+/gu, ' ').trim() || (attachments.items.length ? `${attachments.items.length} photo${attachments.items.length === 1 ? '' : 's'} attached` : 'Draft message')}
              </ReedText>
            </Pressable>
          ) : null}
          {fullWave ? <View style={{ position: 'absolute', left: 2, top: 0, bottom: 0, justifyContent: 'center', pointerEvents: 'none' }}>
            <CaptureTime elapsedMs={voice.state.elapsedMs ?? 0} quiet={!!voice.state.quiet} remainingMs={voice.state.remainingMs ?? 0} warning={capturing ? voice.state.warning ?? null : null} />
          </View> : null}
        </Animated.View>
        {dictation ? <MicControl
          capturing={capturing}
          fullWave={fullWave}
          pending={pending && !fullWave}
          style={micPosition}
          disabled={!capturing && (voice.state.capture === 'finalizing' || voice.state.canStart === false)}
          onShowWave={() => { setTypingWhileCapturing(false); inputRef.current?.blur(); }}
          onStart={startVoice}
        /> : null}
        {showAction ? (
          <ActionControl
            capturing={capturing}
            held={held}
            pending={pending && fullWave}
            preparing={attachments.preparing}
            style={actionPosition}
            stop={voice.stop}
            onSend={() => { if (draft.send(text) && interaction.focused) inputRef.current?.focus(); }}
          />
        ) : null}
        {dictation ? <FoldStrokes geometry={geometry} mode={fullWave ? 'full' : capturing ? 'typing' : 'idle'} tone={tone} /> : null}
      </View>
    </Animated.View>
    </View>
  );
}

/**
 * Fast or Thinking, as one quiet word in the open editor's toolbar. Tapping switches; the choice
 * stays on this device and applies to the next message that starts a reply. Thinking reads in
 * accent ink.
 */
function ReplyModeToggle() {
  const { theme } = useReedTheme();
  const { mode, setMode } = useReplyMode();
  const thinking = mode === 'thinking';
  return (
    <HapticPressable
      accessibilityRole="switch"
      accessibilityLabel="Thinking mode"
      accessibilityHint={thinking ? 'Reed takes longer and thinks harder before he replies.' : 'Reed replies quickly, and takes longer on his own when a question needs it.'}
      accessibilityState={{ checked: thinking }}
      hapticValue={thinking}
      hitSlop={4}
      onPressIn={retainComposerFocus}
      onPress={() => setMode(thinking ? 'fast' : 'thinking')}
      style={({ pressed }) => [styles.composerModeToggle, getTapScaleStyle(pressed)]}
    >
      <ReedText variant="caption" style={{ color: String(thinking ? theme.colors.accentInk : theme.colors.inkMuted) }}>
        {thinking ? 'Thinking' : 'Fast'}
      </ReedText>
    </HapticPressable>
  );
}

/** Elapsed time while voice holds the field. The last 30 seconds count down in warm ink. */
function CaptureTime({ elapsedMs, quiet, remainingMs, warning }: { elapsedMs: number; quiet: boolean; remainingMs: number; warning: 'gentle' | 'ending' | null }) {
  const { theme } = useReedTheme();
  const reduced = useReedReducedMotion();
  const pulse = useSharedValue(1);
  useEffect(() => {
    // One brief lift at five minutes: a good place to finish the thought. No repeat.
    if (warning !== 'gentle' || reduced) return;
    pulse.set(withSequence(withTiming(1.14, { duration: reedMotion.durations.standard, easing: reedReanimatedEasing.easeOut }), withSpring(1, reedSprings.pop)));
  }, [pulse, reduced, warning]);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: pulse.get() }] }));
  const ending = warning === 'ending';
  return (
    <Animated.View style={[{ width: FOLD_TIMER_WIDTH, transformOrigin: 'left center' }, style]}>
      <ReedText
        style={{ color: String(ending || quiet ? theme.colors.dataWarm : warning === 'gentle' ? theme.colors.ink : theme.colors.inkSecondary), fontVariant: ['tabular-nums'] }}
        variant="caption"
      >
        {formatClock(ending ? remainingMs : elapsedMs)}
      </ReedText>
    </Animated.View>
  );
}
function formatClock(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** The mic's own strokes are drawn by FoldStrokes above it; this is the press target. */
function MicControl({ capturing, disabled, fullWave, onShowWave, onStart, pending, style }: {
  capturing: boolean;
  disabled: boolean;
  fullWave: boolean;
  onShowWave: () => void;
  onStart: () => void;
  pending: boolean;
  style: ViewStyle;
}) {
  return (
    <Animated.View
      aria-hidden={fullWave}

      style={[styles.composerControl, style, { pointerEvents: fullWave ? 'none' : 'auto' }]}
    >
      {pending ? <PendingRing /> : null}
      <HapticPressable
        feedback="direct"
        accessibilityHint={capturing ? 'Hides the keyboard and shows the waveform. Recording continues.' : 'Record a message. The text joins your draft for review before sending.'}
        accessibilityLabel={capturing ? 'Show full waveform' : 'Start voice mode'}
        accessibilityRole="button"
        accessibilityState={{ busy: pending, disabled }}
        disabled={disabled}
        hitSlop={4}
        onPress={capturing ? onShowWave : onStart}
        onPressIn={retainComposerFocus}
        style={({ pressed }) => [styles.composerControl, getTapScaleStyle(pressed)]}
      />
    </Animated.View>
  );
}

function ActionControl({ capturing, held, onSend, pending, preparing, stop, style }: {
  capturing: boolean;
  held: boolean;
  onSend: () => void;
  pending: boolean;
  preparing: boolean;
  stop: () => void;
  style: ViewStyle;
}) {
  const { theme } = useReedTheme();
  const reduced = useReedReducedMotion();
  const shake = useSharedValue(0);
  const dim = !capturing && !held && preparing;
  const fill = capturing ? String(theme.colors.surfaceRaised) : held ? withColorAlpha(String(theme.colors.surfaceRaised), 0) : String(theme.colors.accent);
  const ink = capturing ? String(theme.colors.ink) : held ? String(theme.colors.inkMuted) : String(theme.colors.accentText);
  const buttonStyle = useAnimatedStyle(() => ({
    backgroundColor: withTiming(fill, { duration: reedMotion.durations.standard }),
    opacity: withTiming(dim ? 0.4 : 1, { duration: reedMotion.durations.standard }),
    transform: [{ translateX: reduced ? 0 : shake.get() }],
  }));
  function press() {
    if (capturing) { stop(); return; }
    if (held) return;
    if (preparing) {
      if (!reduced) {
        const timing = { duration: reedMotion.composer.refusedMs / 4, easing: reedReanimatedEasing.easeOut };
        shake.set(withSequence(withTiming(reedMotion.composer.refusedX, timing), withTiming(-reedMotion.composer.refusedX, timing), withTiming(reedMotion.composer.refusedX, timing), withTiming(0, timing)));
      }
      return;
    }
    onSend();
  }
  return (
    <Animated.View

      style={[styles.composerControl, style, buttonStyle]}
    >
      {pending ? <PendingRing /> : null}
      <HapticPressable feedback={!capturing && held ? false : 'direct'}
        accessibilityHint={capturing ? 'Stops recording. The text joins your draft; nothing is sent.' : held ? 'Waiting for your voice to become text.' : 'Sends your message to Reed.'}
        accessibilityLabel={capturing ? 'Finish recording' : 'Send message'}
        accessibilityRole="button"
        accessibilityState={{ busy: !capturing && held, disabled: !capturing && held }}
        disabled={!capturing && held}
        hitSlop={4}
        onPress={press}
        onPressIn={retainComposerFocus}
        style={({ pressed }) => [styles.composerControl, getTapScaleStyle(pressed)]}
      >
        <ActionGlyph color={ink} square={capturing} />
      </HapticPressable>
    </Animated.View>
  );
}

function AttachmentTray({
  attachments,
  onRemoveAttachment,
}: {
  attachments: ReedDraftAttachment[];
  onRemoveAttachment: (attachmentId: string) => void;
}) {
  const { theme } = useReedTheme();

  return (
    <View style={styles.attachmentTray}>
      <ScrollView
        contentContainerStyle={styles.attachmentPreviewContent}
        horizontal
        keyboardShouldPersistTaps="handled"
        showsHorizontalScrollIndicator={false}
      >
        {attachments.map(attachment => (
          <View
            key={attachment.id}
            style={[
              styles.attachmentPreview,
              {
                backgroundColor: theme.colors.surfaceRaised,
                borderColor: attachment.status === 'failed' ? theme.colors.dangerBorder : 'transparent',
              },
            ]}
          >
            <Image
              accessibilityIgnoresInvertColors
              resizeMode="cover"
              source={{ uri: attachment.uri }}
              style={styles.attachmentImage}
            />
            {attachment.status !== 'ready' ? (
              <View style={styles.attachmentStatusOverlay}>
                <Ionicons
                  color={String(theme.colors.accentText)}
                  name={attachment.status === 'failed' ? 'warning-outline' : 'sync-outline'}
                  size={16}
                />
              </View>
            ) : null}
            <Pressable
              accessibilityLabel={`Remove ${attachment.name}`}
              accessibilityRole="button"
              onPress={() => onRemoveAttachment(attachment.id)}
              style={({ pressed }) => [
                styles.attachmentRemoveButton,
                { backgroundColor: theme.colors.canvas },
                getTapScaleStyle(pressed),
              ]}
            >
              <Ionicons color={String(theme.colors.ink)} name="close" size={13} />
            </Pressable>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}
