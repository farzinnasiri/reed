import { v, type Infer } from 'convex/values';

// Shared by the schema and convex/reedEvalFlags.ts. Kept apart so the schema does not import a
// module that registers functions.

/** Bounds on what a reply keeps for eval cases, so a long turn never bloats the message row. */
export const EVAL_META_LIMITS = { briefChars: 4_000, toolCalls: 40 } as const;

export const evalMetaValidator = v.object({
  brief: v.optional(v.string()),
  toolCalls: v.optional(v.array(v.string())),
});
export type EvalMeta = Infer<typeof evalMetaValidator>;

/** Trims what a turn produced to the stored shape; returns undefined when there is nothing to keep. */
export function toEvalMeta(result: { brief?: string; toolCalls?: string[] }): EvalMeta | undefined {
  const brief = result.brief?.trim().slice(0, EVAL_META_LIMITS.briefChars);
  const toolCalls = result.toolCalls?.slice(0, EVAL_META_LIMITS.toolCalls);
  if (!brief && !toolCalls?.length) return undefined;
  return { ...(brief ? { brief } : {}), ...(toolCalls?.length ? { toolCalls } : {}) };
}

export const evalSurfaceValidator = v.union(
  v.literal('chat'),
  v.literal('workout'),
  v.literal('intake'),
  v.literal('outreach'),
  v.literal('background_job'),
);
export type EvalSurface = Infer<typeof evalSurfaceValidator>;

export const evalFlagSnapshotValidator = v.object({
  surface: evalSurfaceValidator,
  userMessage: v.optional(v.string()),
  assistantReply: v.string(),
  brief: v.optional(v.string()),
  toolCalls: v.optional(v.array(v.string())),
  // Oldest first; ends before the triggering user message (or before the reply when there is none).
  recentMessages: v.array(v.object({ role: v.union(v.literal('user'), v.literal('assistant')), content: v.string(), at: v.number() })),
  activeNotes: v.array(v.object({ key: v.string(), kind: v.string(), text: v.string(), source: v.string() })),
  mentalModel: v.optional(v.string()),
  timeZone: v.optional(v.string()),
});
export type EvalFlagSnapshot = Infer<typeof evalFlagSnapshotValidator>;
