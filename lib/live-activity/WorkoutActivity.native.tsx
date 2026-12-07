import { Circle, HStack, Image, ProgressView, RoundedRectangle, Spacer, Text, VStack, ZStack } from '@expo/ui/swift-ui';
import {
  accessibilityLabel, activityBackgroundTint, background, font, foregroundStyle, frame, labelsHidden, lineLimit,
  monospacedDigit, multilineTextAlignment, padding, progressViewStyle, resizable, shapes, tint,
} from '@expo/ui/swift-ui/modifiers';
import { createLiveActivity, type LiveActivityEnvironment } from 'expo-widgets';
import type { WorkoutActivityProps } from './workout-activity';

/**
 * Reed on the Dynamic Island and the Lock Screen. Reed's own orb is the leading graphic, wearing the
 * face for the phase; during rest it sits inside the rest ring from the rest view. Every clock is a
 * native timer, so it counts while Reed is suspended. Design: prototypes/dynamic-island.html.
 */
function WorkoutActivity(props: WorkoutActivityProps, environment: LiveActivityEnvironment) {
  'widget';
  // Serialized into the extension: only props, the environment and @expo/ui exist in here.
  const dim = !!environment.isLuminanceReduced;
  // A rest that ran out while Reed was suspended: the activity went stale at the deadline.
  const phase = props.phase === 'rest' && (environment.isStale || (props.restUntil !== null && props.restUntil <= Date.now()))
    ? 'restOver'
    : props.phase;
  const expired = phase === 'restOver' && props.phase === 'rest';
  const face = expired ? 'ready' : props.face;
  const detail = expired ? props.detail.replace(/^Rest/, 'Rest complete') : props.detail;

  // Reed's tokens. The island is always black; the lock card is canvas.
  const ink = '#f4efe8';
  const ink2 = '#b8afa4';
  const muted = '#938a7f';
  const track = '#34302a';
  const canvas = '#121110';
  const line = '#221f1c';
  const accent = dim ? muted : props.accent;
  const accentInk = dim ? ink2 : props.accentInk;

  const orb = (size: number) => props.faces
    ? <Image uiImage={`${props.faces}/${face}.png`} modifiers={[resizable(), frame({ width: size, height: size })]} />
    : <Circle modifiers={[foregroundStyle('#15161a'), frame({ width: size, height: size })]} />;

  // Reed inside the rest ring. SwiftUI's circular timer prints its own time in the middle; drawing that
  // time in the background colour and the orb on top leaves only the ring.
  const ringed = (size: number, cover: string) => {
    const inner = Math.round(size * 0.72);
    const ringStyle = [progressViewStyle('circular'), labelsHidden(), foregroundStyle(cover), frame({ width: size, height: size })];
    return <ZStack modifiers={[frame({ width: size, height: size })]}>
      {phase === 'rest' && props.restFrom !== null && props.restUntil !== null
        ? <ProgressView timerInterval={{ lower: new Date(props.restFrom), upper: new Date(props.restUntil) }} countsDown modifiers={[...ringStyle, tint(accent)]} />
        : <ProgressView value={props.restTotalSeconds ? props.restLeftSeconds / props.restTotalSeconds : 0} modifiers={[...ringStyle, tint(muted)]} />}
      <ZStack modifiers={[frame({ width: inner, height: inner }), background(cover, shapes.circle())]}>{orb(inner)}</ZStack>
    </ZStack>;
  };
  const lead = (size: number, cover: string) => phase === 'rest' || phase === 'restPaused' ? ringed(size, cover) : orb(size);

  const said = phase === 'rest' ? `${props.exercise}, resting before set ${props.setNext}`
    : phase === 'restOver' ? `${props.exercise}, set ${props.setNext} is ready`
    : phase === 'restPaused' ? `${props.exercise}, rest paused`
    : phase === 'run' ? `${props.exercise}, running`
    : phase === 'runPaused' ? `${props.exercise}, paused`
    : phase === 'set' ? `${props.exercise}, set ${props.setNext}`
    : props.exercise;

  // The number that matters. Accent counts down, ink counts up, muted is stopped.
  const clock = (size: number, width: number) => {
    const style = [font({ size, weight: 'semibold' }), monospacedDigit(), lineLimit(1), multilineTextAlignment('trailing'), frame({ width, alignment: 'trailing' })];
    if (phase === 'rest' && props.restFrom !== null && props.restUntil !== null) {
      return <Text timerInterval={{ lower: new Date(props.restFrom), upper: new Date(props.restUntil) }} countsDown modifiers={[...style, foregroundStyle(accentInk)]} />;
    }
    if (phase === 'run' && props.runFrom !== null) {
      return <Text timerInterval={{ lower: new Date(props.runFrom), upper: new Date(props.runFrom + 86_400_000) }} countsDown={false} modifiers={[...style, foregroundStyle(ink)]} />;
    }
    const seconds = phase === 'restPaused' ? props.restLeftSeconds : props.runSeconds;
    const stopped = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    if (phase === 'restPaused' || phase === 'runPaused') return <Text modifiers={[...style, foregroundStyle(muted)]}>{stopped}</Text>;
    if (phase === 'set' || phase === 'restOver') {
      return <Text modifiers={[...style, foregroundStyle(phase === 'restOver' ? accentInk : ink)]}>{`Set ${props.setNext}`}</Text>;
    }
    return null;
  };
  const under = { rest: 'left', restPaused: 'paused', restOver: 'is ready', set: 'up next', run: 'running', runPaused: 'paused', open: '', saved: '' }[phase];

  // This exercise's sets as the Pulse's bars: logged in accent, the next one in track.
  const bars = (height: number) => <HStack spacing={3}>
    {Array.from({ length: Math.min(props.setsDone, 8) }, (_, index) =>
      <RoundedRectangle key={index} cornerRadius={3} modifiers={[foregroundStyle(accent), frame({ width: 6, height })]} />)}
    {props.setNext !== null && <RoundedRectangle cornerRadius={3} modifiers={[foregroundStyle(track), frame({ width: 6, height })]} />}
  </HStack>;
  const setsLabel = `${props.setsDone} ${props.setsDone === 1 ? 'set' : 'sets'}`;
  const sessionClock = (color: string) => props.sessionFrom !== null
    ? <Text timerInterval={{ lower: new Date(props.sessionFrom), upper: new Date(props.sessionFrom + 86_400_000) }} countsDown={false}
        modifiers={[font({ size: 13, weight: 'medium' }), monospacedDigit(), foregroundStyle(color), lineLimit(1), frame({ width: 58, alignment: 'trailing' })]} />
    : null;

  const words = (titleSize: number) => <VStack alignment="leading" spacing={2}>
    <Text modifiers={[font({ size: titleSize, weight: 'semibold' }), foregroundStyle(ink), lineLimit(1)]}>{props.exercise}</Text>
    <Text modifiers={[font({ size: 13, weight: 'medium' }), foregroundStyle(ink2), lineLimit(1)]}>{detail}</Text>
  </VStack>;

  const footer = <HStack spacing={8}>
    {props.setNext !== null || props.setsDone > 0
      ? <HStack spacing={8}>{bars(14)}<Text modifiers={[font({ size: 13, weight: 'semibold' }), foregroundStyle(ink2)]}>{setsLabel}</Text></HStack>
      : <Text modifiers={[font({ size: 13, weight: 'semibold' }), foregroundStyle(ink2)]}>{phase === 'saved' ? 'Tap to see the recap' : 'Tap to open the workout'}</Text>}
    <Spacer />
    {phase === 'saved'
      ? null
      : <HStack spacing={5}>
          {sessionClock(muted)}
          <Text modifiers={[font({ size: 13, weight: 'medium' }), foregroundStyle(muted)]}>{`· ${props.sessionSets} sets`}</Text>
        </HStack>}
  </HStack>;

  return {
    banner: <VStack alignment="leading" spacing={12} modifiers={[padding({ horizontal: 16, vertical: 15 }), activityBackgroundTint(canvas), accessibilityLabel(said)]}>
      <HStack spacing={14}>
        {lead(58, canvas)}
        {words(17.5)}
        <Spacer minLength={8} />
        {clock(38, 108)}
      </HStack>
      <RoundedRectangle cornerRadius={0} modifiers={[foregroundStyle(line), frame({ height: 1 })]} />
      {footer}
    </VStack>,
    bannerSmall: <HStack spacing={8} modifiers={[padding({ all: 10 }), activityBackgroundTint(canvas)]}>
      {lead(30, canvas)}
      <VStack alignment="leading" spacing={0}>
        <Text modifiers={[font({ size: 13, weight: 'semibold' }), foregroundStyle(ink), lineLimit(1)]}>{props.exercise}</Text>
        {clock(17, 64)}
      </VStack>
    </HStack>,
    compactLeading: <HStack modifiers={[accessibilityLabel(said)]}>{lead(24, '#000000')}</HStack>,
    compactTrailing: clock(15, 54) ?? sessionClock(ink),
    minimal: lead(22, '#000000'),
    expandedLeading: <HStack modifiers={[padding({ leading: 6, top: 6 })]}>{lead(54, '#000000')}</HStack>,
    expandedTrailing: <VStack alignment="trailing" spacing={1} modifiers={[padding({ trailing: 6, top: 6 })]}>
      {clock(34, 120)}
      {under ? <Text modifiers={[font({ size: 12, weight: 'medium' }), foregroundStyle(muted)]}>{under}</Text> : null}
    </VStack>,
    expandedBottom: <HStack alignment="bottom" spacing={12} modifiers={[padding({ horizontal: 8, top: 4, bottom: 6 }), accessibilityLabel(said)]}>
      {words(17)}
      <Spacer minLength={8} />
      {props.setNext !== null || props.setsDone > 0
        ? <VStack alignment="trailing" spacing={6}>{bars(14)}<Text modifiers={[font({ size: 12, weight: 'medium' }), foregroundStyle(muted)]}>{setsLabel}</Text></VStack>
        : <HStack spacing={4}>{sessionClock(muted)}</HStack>}
    </HStack>,
  };
}

export default createLiveActivity('ReedWorkout', WorkoutActivity);
