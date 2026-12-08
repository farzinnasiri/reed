import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetScrollView,
  BottomSheetView,
  type BottomSheetBackdropProps,
} from '@gorhom/bottom-sheet';
import { useCallback, useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { BackHandler, Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, { ReduceMotion, useAnimatedReaction, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { useReedReducedMotion as useReducedMotion } from '@/design/use-reed-reduced-motion';
import { scheduleOnRN } from 'react-native-worklets';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { reedMotion, reedSprings } from '@/design/motion';
import { criticalSpring } from '@/design/sheet-spring';
import { useReedTheme } from '@/design/provider';
import { useStageRecedeProgress } from '@/design/stage-recede';
import { reedSessionMetrics, reedSheetMetrics } from '@/design/system';
import { createSheetLifecycle, type SheetLifecycle } from './reed-sheet-lifecycle';

type ReedSheetProps = {
  children: ReactNode;
  /**
   * Show the sheet while true and close it when false. The usual way to drive a sheet; use the
   * `ref` instead (present/dismiss) only when opening is an event rather than state.
   */
  open?: boolean;
  onDismiss?: () => void;
  /** Called the moment the sheet starts closing (a drag, the scrim, Back), not when it has finished: `onDismiss` waits for the end. */
  onClosing?: () => void;
  ref?: Ref<BottomSheetModal>;
  /** Wrap the content in a scroll view; the sheet still grows with its content up to the screen. */
  scrollable?: boolean;
  /** Fixed conversation height; content owns its list and footer. */
  conversation?: boolean;
  /**
   * A focused sheet with a fixed header/footer; its content owns scrolling. Give several fractions
   * for a sheet that rests at more than one height (smallest first); the content is laid out at the
   * tallest, so moving between them never re-lays it out.
   */
  heightFraction?: number | readonly number[];
  /** Which of the `heightFraction`s the sheet rests at; change it to move the sheet there. */
  snapIndex?: number;
  /** Called when the sheet comes to rest at one of its heights, including after a drag. */
  onSnapIndexChange?: (index: number) => void;
  /** A sheet can return to its parent section before dismissing. */
  onBack?: () => void;
  position?: SharedValue<number>;
};

// `reedSprings.sheet` (450ms, dampingRatio 1) as plain physics: gorhom treats any config that has
// `duration` as a timing animation, so the duration-based token cannot be passed to it.
const SHEET_SPRING = criticalSpring(reedSprings.sheet.duration);
// A close we start (close button, scrim, Back, `open` going false) is the system answering a tap:
// a little quicker than the arrival. A drag keeps gorhom's own release, which carries the finger.
const SHEET_EXIT_SPRING = criticalSpring(reedSprings.sheetExit.duration);

// Reduce Motion: place the sheet immediately, then fade it. Dismiss waits for the fade before
// unmounting the modal, so gorhom cannot turn it into a slide or an abrupt disappearance.
const SHEET_REDUCED_MOTION = {
  duration: 0,
  reduceMotion: ReduceMotion.Never,
} as const;

/**
 * The bottom sheet: `sheet` colour, 36 top radius, grabber, scrim, spring, keyboard handling,
 * dynamic height and the Android back button (Escape on web). Present it with `ref.current?.present()`; it needs
 * `BottomSheetModalProvider` above it. If a `StageRecedeProvider` is mounted, opening the sheet
 * recedes the stage. Start its content with `ReedSheetHeader` (`./reed-sheet-header`).
 *
 * Opening and closing go through `createSheetLifecycle` (see `./reed-sheet-lifecycle`): repeat
 * closes are ignored, a close asked for before the sheet appears waits for it, and reopening while
 * it closes brings it back up instead of reporting a dismissal.
 */
export function ReedSheet({ children, onClosing, onDismiss, open, ref, scrollable = false, conversation = false, heightFraction, onBack, onSnapIndexChange, position, snapIndex }: ReedSheetProps) {
  const { theme } = useReedTheme();
  const insets = useSafeAreaInsets();
  const fractions = heightFraction === undefined
    ? conversation ? [reedSessionMetrics.sheetFraction] : undefined
    : typeof heightFraction === 'number' ? [heightFraction] : [...heightFraction];
  // Content is laid out at the tallest height; the sheet only slides over it.
  const fixedFraction = fractions ? Math.max(...fractions) : undefined;
  const reduceMotion = useReducedMotion();
  const stageRecede = useStageRecedeProgress();
  const animatedIndex = useSharedValue(-1);
  const opacity = useSharedValue(0);
  const [isOpen, setIsOpen] = useState(false);
  const sheetRef = useRef<BottomSheetModal | null>(null);
  const restingIndex = useRef(snapIndex ?? 0);
  const handleRef = useRef<BottomSheetModal | null>(null);
  // Read by the lifecycle driver, which is created once.
  const reduceMotionRef = useRef(reduceMotion);
  useEffect(() => { reduceMotionRef.current = reduceMotion; }, [reduceMotion]);

  useAnimatedReaction(
    () => ({ index: animatedIndex.value, opacity: opacity.value }),
    ({ index, opacity: fade }) => {
      if (stageRecede) {
        stageRecede.value = reduceMotion ? fade : Math.min(1, Math.max(0, index + 1));
      }
    },
  );
  const fadeStyle = useAnimatedStyle(() => ({ opacity: reduceMotion ? opacity.value : 1 }));
  // Created on first use (an effect or a handler, never render) and kept for the sheet's life.
  const lifecycleRef = useRef<SheetLifecycle | null>(null);
  const lifecycle = useCallback((): SheetLifecycle => {
    if (lifecycleRef.current) return lifecycleRef.current;
    // The fade can finish in the frame a reopen arrives; only a sheet still closing drops out.
    const finishFade = () => {
      if (created.phase === 'closing') sheetRef.current?.close(SHEET_REDUCED_MOTION);
    };
    const created = createSheetLifecycle({
      present: () => {
        if (reduceMotionRef.current && animatedIndex.value >= 0) {
          // Reopened during the Reduce Motion fade: gorhom never left its height, so fade back.
          opacity.value = withTiming(1, { duration: reedMotion.durations.standard, reduceMotion: ReduceMotion.Never });
          created.shown();
          return;
        }
        opacity.value = reduceMotionRef.current ? 0 : 1;
        sheetRef.current?.present();
      },
      close: () => {
        if (!reduceMotionRef.current) {
          sheetRef.current?.close(SHEET_EXIT_SPRING);
          return;
        }
        opacity.value = withTiming(0, { duration: reedMotion.durations.standard, reduceMotion: ReduceMotion.Never }, finished => {
          if (finished) scheduleOnRN(finishFade);
        });
      },
    });
    lifecycleRef.current = created;
    return created;
  }, [animatedIndex, opacity]);
  const dismissSheet = useCallback(() => lifecycle().dismiss(), [lifecycle]);

  useEffect(() => {
    if (open === undefined) return;
    if (open) lifecycle().present();
    else lifecycle().dismiss();
  }, [lifecycle, open]);

  // Move to the requested height. The sheet reports where it came to rest, so a request for the
  // height it is already at (or just dragged to) does nothing.
  useEffect(() => {
    if (snapIndex === undefined || !isOpen || restingIndex.current === snapIndex) return;
    restingIndex.current = snapIndex;
    sheetRef.current?.snapToIndex(snapIndex);
  }, [isOpen, snapIndex]);

  // The web equivalent of the Android back button.
  useEffect(() => {
    if (!isOpen || Platform.OS !== 'web') return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (onBack) onBack();
      else dismissSheet();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dismissSheet, isOpen, onBack]);

  useEffect(() => {
    if (!isOpen || Platform.OS !== 'android') {
      return;
    }

    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (onBack) onBack();
      else dismissSheet();
      return true;
    });

    return () => subscription.remove();
  }, [dismissSheet, isOpen, onBack]);

  const setRefs = useCallback(
    (instance: BottomSheetModal | null) => {
      sheetRef.current = instance;
      // Callers present and dismiss through the lifecycle, never gorhom directly.
      const handle: BottomSheetModal | null = instance ? {
        ...instance,
        dismiss: () => lifecycle().dismiss(),
        present: () => lifecycle().present(),
      } : null;
      handleRef.current = handle;
      if (typeof ref === 'function') {
        ref(handle);
      } else if (ref) {
        ref.current = handle;
      }
    },
    [lifecycle, ref],
  );

  // The scrim closes through the lifecycle too (gorhom's own press-to-close would bypass it).
  const closeButton = useCallback(
    () => <Pressable accessibilityRole="button" accessibilityLabel="Close sheet" onPress={dismissSheet} style={StyleSheet.absoluteFill} />,
    [dismissSheet],
  );
  const renderBackdrop = useCallback(
    (props: BottomSheetBackdropProps) => reduceMotion ? (
      <Animated.View style={[props.style, { backgroundColor: theme.colors.scrim }, fadeStyle]}>{closeButton()}</Animated.View>
    ) : (
      <BottomSheetBackdrop
        {...props}
        accessible={false}
        accessibilityRole={null as unknown as undefined}
        appearsOnIndex={0}
        disappearsOnIndex={-1}
        opacity={1}
        pressBehavior="none"
        style={[props.style, { backgroundColor: theme.colors.scrim }]}
      >
        {closeButton()}
      </BottomSheetBackdrop>
    ),
    [closeButton, fadeStyle, reduceMotion, theme.colors.scrim],
  );

  const contentStyle = {
    paddingBottom: insets.bottom + theme.spacing.md,
    paddingHorizontal: theme.spacing.gutter,
  };

  return (
    <BottomSheetModal
      android_keyboardInputMode="adjustResize"
      animatedIndex={animatedIndex}
      animatedPosition={position}
      animationConfigs={reduceMotion ? SHEET_REDUCED_MOTION : SHEET_SPRING}
      backdropComponent={renderBackdrop}
      backgroundStyle={{
        backgroundColor: theme.colors.sheet,
        borderTopLeftRadius: theme.radii.sheet,
        borderTopRightRadius: theme.radii.sheet,
      }}
      enableDynamicSizing={fixedFraction === undefined}
      index={snapIndex}
      snapPoints={fractions?.map(fraction => `${fraction * 100}%`)}
      enablePanDownToClose
      handleStyle={fixedFraction !== undefined ? { height: reedSessionMetrics.handle, paddingVertical: 0, justifyContent: 'center' } : undefined}
      handleIndicatorStyle={{
        backgroundColor: theme.colors.surfaceHigh,
        borderRadius: theme.radii.pill,
        height: reedSheetMetrics.grabberHeight,
        width: reedSheetMetrics.grabberWidth,
      }}
      keyboardBehavior="interactive"
      keyboardBlurBehavior="restore"
      onAnimate={(_from, to) => {
        setIsOpen(to >= 0);
        if (to >= 0) {
          lifecycle().shown();
        } else {
          lifecycle().hiding();
          onClosing?.();
        }
      }}
      onChange={index => {
        setIsOpen(index >= 0);
        if (index >= 0) {
          lifecycle().shown();
          restingIndex.current = index;
          onSnapIndexChange?.(index);
        }
        if (reduceMotion) opacity.value = index >= 0
          ? withTiming(1, { duration: reedMotion.durations.standard, reduceMotion: ReduceMotion.Never })
          : 0;
      }}
      onDismiss={() => {
        // Reopened after gorhom was already past the point of coming back: show it again (once
        // gorhom has unmounted) rather than telling the parent it closed.
        if (lifecycle().dismissed() === 'reopen') requestAnimationFrame(() => lifecycle().present());
        else onDismiss?.();
      }}
      ref={setRefs}
      style={fadeStyle}
      topInset={insets.top}
    >
      {scrollable ? (
        <BottomSheetScrollView contentContainerStyle={contentStyle}>{children}</BottomSheetScrollView>
      ) : fixedFraction !== undefined ? (
        // Not BottomSheetView: it is absolutely positioned with no bottom edge, so `flex: 1` never
        // bounds it on a phone and a footer under a long list ends up below the screen. In the flow,
        // `flex: 1` fills the content area gorhom sizes for us, which already excludes the keyboard.
        <View style={styles.fixedContent}>{children}</View>
      ) : (
        <BottomSheetView style={contentStyle}>{children}</BottomSheetView>
      )}
    </BottomSheetModal>
  );
}

const styles = StyleSheet.create({
  fixedContent: { flex: 1, minHeight: 0 },
});
