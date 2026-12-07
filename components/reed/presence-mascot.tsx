import { useEffect, useLayoutEffect, useRef } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { reedMotion, reedSprings, reedReanimatedEasing } from '@/design/motion';
import { reedHomeMascotMetrics } from '@/design/system';
import { useReedReducedMotion } from '@/design/use-reed-reduced-motion';
import { MascotTouch } from './presence/mascot-touch';
import { useEntryAnimation } from '@/design/use-entry-animation';
import type { ReedPresenceState } from './presence/presence-state';
import { mascotSizes, ReedMascot, type MascotController } from './mascot';
import { fitTypingMascot } from './composer-layout';
import { PRESENCE_ROW_HEIGHT } from './presence-row';

/** Where the mascot sits: its centre in stage coordinates and its drawn size. */
export type MascotAnchor = { cx: number; cy: number; size: number };

// The mascot is drawn once at its largest hero size and scaled down to wherever it is, so one
// instance serves the hero and the corner and is never scaled up (which would blur it).
const HERO_DOCK_GAP = 24;
const BASE_SIZE = Math.round(mascotSizes.hero * reedHomeMascotMetrics.quietScale);

type PresenceMascotProps = {
  editing: boolean;
  keyboardOpen: boolean;
  headerBottom: number;
  corner: MascotAnchor;
  state: ReedPresenceState;
  onTalk: () => void;
  /** Null until the today view has measured its hero slot. */
  hero: MascotAnchor | null;
  keyboardLift: SharedValue<number>;
  keyboardProgress: SharedValue<number>;
  mascot: MascotController;
  placement: 'corner' | 'hero';
  /** The today view's scroll offset: the hero slot scrolls, so the mascot follows it. */
  scrollY: SharedValue<number>;
};

/**
 * The one mascot on home. It lives in an overlay above the thread and glides between the hero
 * slot (today mode) and the corner slot (chat mode) with `reedSprings.morph`. Going to the hero
 * is a cut, not a reverse glide. With Reduce Motion it crossfades instead of travelling.
 */
export function PresenceMascot({ corner, hero, keyboardLift, keyboardProgress, mascot, placement, scrollY, state, onTalk, editing, headerBottom, keyboardOpen }: PresenceMascotProps) {
  const reduceMotion = useReedReducedMotion();
  const editingProgress = useSharedValue(editing ? 1 : 0);
  useLayoutEffect(() => {
    // The software keyboard owns its whole cycle. Keep the hardware-keyboard fallback at rest
    // behind it, so even a very fast dismissal cannot hand off to an unfinished focus tween.
    if (keyboardOpen) { editingProgress.set(0); return; }
    editingProgress.set(reduceMotion ? Number(editing) : withTiming(Number(editing), {
      duration: reedMotion.composer.editingMs, easing: reedReanimatedEasing.composerEditing,
    }));
  }, [editing, editingProgress, keyboardOpen, reduceMotion]);
  const entry = useEntryAnimation({ enabled: placement === 'hero', fromScale: reedMotion.today.heroScale, translateY: 0 });
  const act = mascot.act;
  useEffect(() => {
    if (placement !== 'hero') return;
    const timer = setTimeout(() => act('tick'), reedMotion.today.nodDelayMs);
    return () => clearTimeout(timer);
  }, [act, placement]);
  const progress = useSharedValue(placement === 'corner' ? 1 : 0);
  const heroX = useSharedValue(hero?.cx ?? 0);
  const heroY = useSharedValue(hero?.cy ?? 0);
  const heroSize = useSharedValue(hero?.size ?? BASE_SIZE);
  const cornerX = useSharedValue(corner.cx);
  const cornerY = useSharedValue(corner.cy);
  const cornerSize = useSharedValue(corner.size);
  const hasHeroAnchor = useRef(hero !== null);
  const previousPlacementRef = useRef(placement);

  const hx = hero?.cx, hy = hero?.cy, hs = hero?.size;
  useLayoutEffect(() => {
    if (hx === undefined || hy === undefined || hs === undefined) return;
    const timing = { duration: reedMotion.composer.editingMs, easing: reedReanimatedEasing.composerEditing };
    const animate = hasHeroAnchor.current && !reduceMotion;
    hasHeroAnchor.current = true;
    // Today can remeasure after an inset/viewport change; retarget rather than teleport.
    heroX.value = animate ? withTiming(hx, timing) : hx;
    heroY.value = animate ? withTiming(hy, timing) : hy;
    heroSize.value = animate ? withTiming(hs, timing) : hs;
  }, [hx, hy, hs, heroSize, heroX, heroY, reduceMotion]);

  // The corner moves with the keyboard; ease it rather than snapping.
  useEffect(() => {
    const ease = { duration: reedMotion.composer.editingMs, easing: reedReanimatedEasing.composerEditing };
    cornerX.value = reduceMotion ? corner.cx : withTiming(corner.cx, ease);
    // Draft growth retargets independently of the keyboard, whose lift stays on the UI clock.
    cornerY.value = reduceMotion ? corner.cy : withTiming(corner.cy, ease);
    cornerSize.value = corner.size;
  }, [corner.cx, corner.cy, corner.size, cornerSize, cornerX, cornerY, reduceMotion]);

  useEffect(() => {
    if (previousPlacementRef.current === placement) return;
    previousPlacementRef.current = placement;

    if (placement === 'hero') {
      progress.value = 0;
    } else {
      progress.value = reduceMotion
        ? withTiming(1, { duration: reedMotion.durations.standard, reduceMotion: ReduceMotion.Never })
        : withSpring(1, reedSprings.morph);
    }
  }, [placement, progress, reduceMotion]);

  const style = useAnimatedStyle(() => {
    const raw = progress.value;
    // Reduce Motion: no travel, the mascot fades out at one slot and in at the other.
    const t = reduceMotion ? (raw > 0.5 ? 1 : 0) : raw;
    const lift = keyboardLift.get();
    // The keyboard raises the composer into the hero's space; rise just enough to stay clear of it.
    // Bounded by the lift itself, so with the keyboard down the hero still scrolls with Today.
    const dockTop = cornerY.value + PRESENCE_ROW_HEIGHT / 2 - lift - HERO_DOCK_GAP;
    // Use one continuous progress for size AND position. A boolean focus clamp teleported the
    // centre on the first frame, while size was still at the old endpoint.
    const editingT = Math.max(0, Math.min(1, keyboardOpen ? keyboardProgress.get() : editingProgress.get()));
    const normalHeroY = heroY.value - scrollY.value;
    const heroFit = fitTypingMascot(headerBottom + 8, dockTop, normalHeroY, Math.min(heroSize.value, mascotSizes.corner));
    const restingFit = fitTypingMascot(headerBottom + 8, dockTop, normalHeroY, heroSize.value);
    const fromY = restingFit.cy + (heroFit.cy - restingFit.cy) * editingT;
    const fromSize = restingFit.size + (heroFit.size - restingFit.size) * editingT;
    const normalCornerY = cornerY.value - lift;
    const cornerFit = fitTypingMascot(headerBottom + 8, dockTop, normalCornerY, cornerSize.value);
    const toY = normalCornerY + (cornerFit.cy - normalCornerY) * editingT;
    const toSize = cornerSize.value + (cornerFit.size - cornerSize.value) * editingT;
    const cx = heroX.value + (cornerX.value - heroX.value) * t;
    const cy = fromY + (toY - fromY) * t;
    const size = fromSize + (toSize - fromSize) * t;
    // Fade through a band instead of flipping visibility at a single pixel of available room.
    const room = Math.max(0, dockTop - headerBottom - 8);
    const visibility = Math.max(0, Math.min(1, (room - 48) / 16));
    const opacity = 1 + (visibility - 1) * editingT;

    return {
      opacity: opacity * (reduceMotion ? Math.abs(raw * 2 - 1) : 1),
      transform: [{ translateX: cx - BASE_SIZE / 2 }, { translateY: cy - BASE_SIZE / 2 }, { scale: size / BASE_SIZE }],
    };
  });

  // In today mode nothing is drawn until the hero slot has been measured.
  const inactive = editing || keyboardOpen;
  const isPlaced = placement === 'corner' || hero !== null;
  // RN Web drops `pointerEvents: 'box-none'` in inline styles, turning a full-screen overlay into
  // `pointer-events: auto` that swallows every tap behind it. On web, CSS `none` on the layer plus
  // `auto` on the mascot child preserves pass-through while keeping mascot taps working.
  const layerPointerEvents = inactive || Platform.OS === 'web' ? 'none' : 'box-none';
  const mascotPointerEvents = inactive ? 'none' : 'auto';

  return (
    <View accessibilityElementsHidden={inactive} importantForAccessibility={inactive ? 'no-hide-descendants' : 'auto'}
      style={[styles.layer, { opacity: isPlaced ? 1 : 0, pointerEvents: layerPointerEvents }]}>
      <Animated.View style={[styles.mascot, style, { pointerEvents: mascotPointerEvents }]}>
        <Animated.View style={entry}><MascotTouch mascot={mascot} state={state} onTalk={onTalk}><ReedMascot mascot={mascot} size={BASE_SIZE} /></MascotTouch></Animated.View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  layer: {
    ...StyleSheet.absoluteFill,
    // Above the dock, whose fade would otherwise dim the mascot's lower edge.
    zIndex: 21,
  },
  mascot: {
    height: BASE_SIZE,
    left: 0,
    position: 'absolute',
    top: 0,
    width: BASE_SIZE,
  },
});
