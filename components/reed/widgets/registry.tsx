import { useMutation, useQuery } from 'convex/react';
import { createContext, useContext, useState } from 'react';
import { View } from 'react-native';
import { api } from '@/convex/_generated/api';
import { ReedText } from '@/components/ui/reed-text';
import { useReedTheme } from '@/design/provider';
import * as haptics from '@/design/haptics';
import { CHECK_IN_STEPS, DEPTH_STEPS, LANGUAGE_STEPS, PUSH_STEPS, WARMTH_STEPS } from '@/reed-engine/prompts/agreement';
import { ReplyChip } from '../reply-chip';
import { WidgetCard } from './widget-card';
import { usePulse } from '@/components/home/pulse/use-pulse';
import type { ReedRelatedSession, ReedWidget } from '../reed.types';
import { PlanCard } from './plan-card';
import { QuickLogCard } from './quick-log-card';
import { SessionChangeCard } from './session-change-card';
import { SessionSummaryCard } from './session-summary-card';
import { WeighInCard } from './weigh-in-card';
import { ActivityEvidenceCard } from './activity-evidence-card';
import { ProbeCard } from './probe-card';
import { CommitmentCard } from './commitment-card';
import { ReedButton } from '@/components/ui/reed-button';
import { GeneratedUi } from './generated-ui';
import type { ReedUi } from '@/reed-engine/ui/types';
import { ExpandableWidget, type WidgetDisclosure } from './expandable-widget';

/** What a widget can ask the home screen to do. */
export type ReedWidgetActions = {
  /** `null` opens the full sheet; a key opens it with that preset selected. */
  openQuickLog: (presetKey: string | null) => void;
  /** Opens the session that is in progress. */
  openWorkout: () => void;
  openSession: (sessionId: string) => void;
  onSessionChangeApplied?: (sessionId: string, exerciseId: string) => void;
  /** Sends a message as the person, for answers given through Reed's generated UI. */
  /** Sends an answer as the person's next message. False when it could not be sent (Reed is still replying). */
  sendReply?: (text: string) => boolean;
  /** Opens How Reed coaches you, with the suggested setting highlighted. */
  openCoaching?: (setting: string, value: string | number) => void;
  /** Opens The Map (journeys and focus). */
  openMap?: () => void;
  /** Opens the camera into the photo markup editor; the photo goes with their next message. */
  openCamera?: () => void;
  /** Opens the photo library into the photo markup editor. */
  openPhotoLibrary?: () => void;
};

const ReedWidgetActionsContext = createContext<ReedWidgetActions | null>(null);

export const ReedWidgetActionsProvider = ReedWidgetActionsContext.Provider;

export function useReedWidgetActions() {
  const actions = useContext(ReedWidgetActionsContext);
  if (!actions) throw new Error('Reed widgets must render inside ReedWidgetActionsProvider.');
  return actions;
}

/**
 * The widget catalog on the client (plan 2.3): maps a stored `kind` to its component. A widget
 * holds references only, so every card reads live data. Kinds this build does not know render
 * nothing, which keeps newer messages harmless on older clients.
 */
export function ReedWidgetView({ related = null, widget, disclosure, compactSession }: { compactSession?: boolean; related?: ReedRelatedSession | null; widget: NonNullable<ReedWidget>; disclosure?: WidgetDisclosure }) {
  const actions = useReedWidgetActions();

  switch (widget.kind) {
    case 'session_summary':
      return wrap(<SessionSummaryCard compact={compactSession} onOpen={actions.openSession} related={related} sessionId={widget.sessionId} />, 'Workout summary', 'barbell-outline');
    case 'weigh_in':
      return <WeighInWidget disclosure={disclosure} />;
    case 'quick_log':
      return <QuickLogCard onOpenQuickLog={actions.openQuickLog} presetKeys={widget.presetKeys} disclosure={disclosure} />;
    case 'plan':
      return wrap(<PlanCard onOpenSession={actions.openSession} onOpenWorkout={actions.openWorkout} plannedSessionId={widget.plannedSessionId} />, 'Your plan', 'list-outline');
    case 'session_change':
      return wrap(<SessionChangeCard actionId={widget.actionId} onApplied={actions.onSessionChangeApplied} />, 'Workout change', 'swap-horizontal-outline');
    case 'coaching':
      return <CoachingSuggestionCard onOpen={actions.openCoaching} setting={widget.setting} value={widget.value} why={widget.why} />;
    case 'activity_evidence':
      return <ActivityEvidenceCard evidenceIds={widget.evidenceIds} />;
    case 'probe':
      return <ProbeCard actions={actions} probeId={widget.probeId} />;
    case 'commitment':
      return <CommitmentCard commitmentId={widget.commitmentId} />;
    case 'map':
      return actions.openMap ? <MapLinkCard onOpen={actions.openMap} /> : null;
    default:
      return null;
  }
  function wrap(content: React.ReactNode, label: string, icon: 'barbell-outline' | 'list-outline' | 'swap-horizontal-outline') {
    return disclosure ? <ExpandableWidget disclosure={disclosure} summary={{ label, icon }}>{content}</ExpandableWidget> : content;
  }
}

// In chat the weigh-in has no today-card payload, so it reads the last weigh-in from the Pulse.
function WeighInWidget({ disclosure }: { disclosure?: WidgetDisclosure }) {
  const pulse = usePulse();

  if (!pulse) return null;

  return <WeighInCard lastKg={pulse.bodyweight?.latestKg ?? null} lastLoggedAt={pulse.bodyweight?.loggedAt ?? null} disclosure={disclosure} />;
}

/** A one-tap way into The Map when Reed is talking about their journeys or focus. */
function MapLinkCard({ onOpen }: { onOpen: () => void }) {
  const { theme } = useReedTheme();
  return (
    <WidgetCard>
      <View style={{ gap: theme.spacing.sm }}>
        <ReedText tone="secondary" variant="body">Your journeys, what leads right now, and what I believe about each.</ReedText>
        <View style={{ flexDirection: 'row' }}>
          <ReedButton hapticTap label="Open your Map" onPress={onOpen} variant="soft" />
        </View>
      </View>
    </WidgetCard>
  );
}

/** Reed suggesting a change to how he coaches them. One tap applies it; consent-gated steps open Settings. */
function CoachingSuggestionCard({ onOpen, setting, value, why }: { onOpen?: (setting: string, value: string | number) => void; setting: string; value: string | number; why: string }) {
  const { theme } = useReedTheme();
  const agreement = useQuery(api.coaching.getMyAgreement, {});
  const update = useMutation(api.coaching.updateMyAgreement);
  const [state, setState] = useState<'idle' | 'saving' | 'done' | 'failed'>('idle');
  const label = coachingLabel(setting, value);
  const current = agreement ? (agreement as Record<string, unknown>)[setting] : undefined;
  const already = current === value;
  const needsConsent = (setting === 'language' && value === 'swearing' && !agreement?.consent.swearing) || (setting === 'push' && value === 3 && !agreement?.consent.relentless);
  async function apply() {
    if (needsConsent || !agreement) { onOpen?.(setting, value); return; }
    setState('saving');
    try { await update({ [setting]: value } as never); setState('done'); haptics.saved(); }
    catch { setState('failed'); haptics.warning(); }
  }
  return (
    <WidgetCard>
      <View style={{ gap: theme.spacing.sm }}>
        <ReedText tone="muted" variant="caption">How I coach you</ReedText>
        <ReedText variant="bodyStrong">{label}</ReedText>
        <ReedText tone="secondary" variant="body">{why}</ReedText>
        {already || state === 'done' ? <ReedText tone="secondary" variant="caption">Done. You can change it any time in Settings.</ReedText> : (
          <View style={{ flexDirection: 'row', gap: theme.spacing.sm }}>
            <ReplyChip disabled={state === 'saving'} label={needsConsent ? 'Review' : state === 'saving' ? 'Saving…' : 'Change it'} onPress={() => void apply()} />
            {onOpen ? <ReplyChip label="Settings" onPress={() => onOpen(setting, value)} /> : null}
          </View>
        )}
        {state === 'failed' ? <ReedText tone="danger" variant="caption">That didn&apos;t save. Try in Settings.</ReedText> : null}
      </View>
    </WidgetCard>
  );
}

function coachingLabel(setting: string, value: string | number) {
  const index = typeof value === 'number' ? value : -1;
  switch (setting) {
    case 'push': return `Push: ${PUSH_STEPS[index] ?? value}`;
    case 'language': return `Language: ${LANGUAGE_STEPS[value as keyof typeof LANGUAGE_STEPS] ?? value}`;
    case 'depth': return `Depth: ${DEPTH_STEPS[index] ?? value}`;
    case 'warmth': return `Warmth: ${WARMTH_STEPS[index] ?? value}`;
    default: return `Check-ins: ${CHECK_IN_STEPS[index] ?? value}`;
  }
}

/** Reed's generated UI for a message, answering through the conversation's send action. */
export function ReedGeneratedUiView({ ui }: { ui: ReedUi }) {
  const actions = useReedWidgetActions();
  return <GeneratedUi onSend={actions.sendReply} ui={ui} />;
}
