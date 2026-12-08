import { v, type Infer } from 'convex/values';
import { z } from 'zod';
import type { Id } from './_generated/dataModel';

export const reedWidgetValidator = v.union(
  v.object({ kind: v.literal('session_summary'), sessionId: v.id('liveSessions') }),
  v.object({ kind: v.literal('weigh_in') }),
  v.object({ kind: v.literal('session_change'), actionId: v.id('reedSessionActions') }),
  v.object({ kind: v.literal('plan'), plannedSessionId: v.id('plannedSessions') }),
  v.object({ kind: v.literal('quick_log'), presetKeys: v.array(v.string()) }),
  v.object({ kind: v.literal('coaching'), setting: v.union(v.literal('push'), v.literal('language'), v.literal('depth'), v.literal('warmth'), v.literal('checkIns')), value: v.union(v.string(), v.number()), why: v.string() }),
  // Activities Reed recorded from the conversation, shown so the person can correct them.
  v.object({ kind: v.literal('activity_evidence'), evidenceIds: v.array(v.id('evidence')) }),
  // Evidence Reed asked for (convex/reedProbes.ts); the card collapses to a receipt once settled.
  v.object({ kind: v.literal('probe'), probeId: v.id('reedProbes') }),
  // A link to The Map, when the reply is about their journeys or focus.
  v.object({ kind: v.literal('map') }),
  // A commitment Reed proposed (convex/commitments.ts); the card follows it to active and its proof.
  v.object({ kind: v.literal('commitment'), commitmentId: v.id('commitments') }),
);
export type ReedWidget = Infer<typeof reedWidgetValidator>;

const MAX_PRESET_KEYS = 6;
const MAX_ACTIVITY_CARDS = 5;
const MAX_REPLIES = 3;
const MAX_REPLY_CHARACTERS = 24;

const widgetOutputSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('session_summary'), sessionId: z.string().min(1) }),
  z.object({ kind: z.literal('weigh_in') }),
  z.object({ kind: z.literal('session_change'), actionId: z.string().min(1) }),
  z.object({ kind: z.literal('plan'), plannedSessionId: z.string().min(1) }),
  z.object({ kind: z.literal('quick_log'), presetKeys: z.array(z.string()).min(1) }),
  z.object({ kind: z.literal('coaching'), setting: z.enum(['push', 'language', 'depth', 'warmth', 'checkIns']), value: z.union([z.string().max(20), z.number()]), why: z.string().max(200) }),
  z.object({ kind: z.literal('activity_evidence'), evidenceIds: z.array(z.string().min(1)).min(1).max(MAX_ACTIVITY_CARDS) }),
  z.object({ kind: z.literal('probe'), probeId: z.string().min(1) }),
  z.object({ kind: z.literal('map') }),
  z.object({ kind: z.literal('commitment'), commitmentId: z.string().min(1) }),
]);
export type WidgetFacts = {
  action?: { _id: string; profileId: string } | null;
  plan?: { _id: string; profileId: string; status: string } | null;
  profileId: string;
  session: { _id: string; profileId: string; status: string } | null;
  enabledPresetKeys: readonly string[];
  /** Evidence saved with this reply; an activity card may only point at these. */
  evidenceIds?: readonly string[];
  /** The probe saved with this reply; a probe card may only point at it. */
  probeId?: string | null;
  /** The commitment saved with this reply; a commitment card may only point at it. */
  commitmentId?: string | null;
};

export function sanitizeReedWidget(value: unknown, facts: WidgetFacts): ReedWidget | undefined {
  let candidate = value;
  if (isRecord(value) && value.kind === 'quick_log' && Array.isArray(value.presetKeys)) {
    const enabled = new Set(facts.enabledPresetKeys);
    const keys = [...new Set(value.presetKeys.filter((key): key is string => typeof key === 'string' && enabled.has(key)))];
    candidate = { kind: 'quick_log', presetKeys: keys.slice(0, MAX_PRESET_KEYS) };
  }
  const parsed = widgetOutputSchema.safeParse(candidate);
  if (!parsed.success) return undefined;
  const widget = parsed.data;
  if (widget.kind === 'session_change') {
    const action = facts.action;
    return action && action._id === widget.actionId && action.profileId === facts.profileId
      ? { kind: 'session_change', actionId: action._id as Id<'reedSessionActions'> } : undefined;
  }
  if (widget.kind === 'plan') {
    const plan = facts.plan;
    return plan && plan._id === widget.plannedSessionId && plan.profileId === facts.profileId && plan.status !== 'dismissed'
      ? { kind: 'plan', plannedSessionId: plan._id as Id<'plannedSessions'> } : undefined;
  }
  if (widget.kind === 'coaching') return { ...widget, why: widget.why.trim().slice(0, 160) };
  if (widget.kind === 'activity_evidence') {
    const saved = new Set(facts.evidenceIds ?? []);
    return widget.evidenceIds.every(id => saved.has(id))
      ? { kind: 'activity_evidence', evidenceIds: [...new Set(widget.evidenceIds)] as Array<Id<'evidence'>> } : undefined;
  }
  if (widget.kind === 'probe') {
    return facts.probeId && widget.probeId === facts.probeId ? { kind: 'probe', probeId: facts.probeId as Id<'reedProbes'> } : undefined;
  }
  if (widget.kind === 'commitment') {
    return facts.commitmentId && widget.commitmentId === facts.commitmentId ? { kind: 'commitment', commitmentId: facts.commitmentId as Id<'commitments'> } : undefined;
  }
  if (widget.kind !== 'session_summary') return widget;
  const session = facts.session;
  return session && session._id === widget.sessionId && session.profileId === facts.profileId && session.status === 'ended'
    ? { kind: 'session_summary', sessionId: session._id as Id<'liveSessions'> } : undefined;
}

export function sanitizeReedReplies(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const replies: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const reply = item.trim().replace(/[.!,:;…。！]+$/u, '');
    const key = reply.toLowerCase();
    if (!reply || /\p{Extended_Pictographic}/u.test(reply) || Array.from(reply).length > MAX_REPLY_CHARACTERS || seen.has(key)) continue;
    replies.push(reply);
    seen.add(key);
    if (replies.length === MAX_REPLIES) break;
  }
  return replies.length ? replies : undefined;
}

export function sanitizeReedPresentation(value: { widget?: unknown; replies?: unknown }, facts: WidgetFacts, content: string) {
  const widget = sanitizeReedWidget(value.widget, facts);
  const replies = content.trim() ? sanitizeReedReplies(value.replies) : undefined;
  return { ...(widget ? { widget } : {}), ...(replies ? { replies } : {}) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
