export type PromptVersion = {
  _id: string;
  content: string;
  contentHash: string;
  createdAt: number;
  key: string;
  status: 'active' | 'archived';
  updatedAt: number;
  version: number;
};

export type ReedProfileOption = {
  _id: string;
  displayName: string | null;
  email: string;
  updatedAt: number;
};

export type ReedDebugContext = {
  loadedAt: number;
  profile: ReedProfileOption;
  activeThread: {
    _id: string;
    agendaItems: string[];
    compactedThroughMessageId: string | null;
    lastMessageAt: number | null;
    updatedAt: number;
  } | null;
  personModel: {
    _id: string;
    summary: string;
    editedByPerson: boolean;
    sourceRevision: number;
    updatedAt: number;
  } | null;
  journeys: Array<{
    _id: string;
    confidence: 'guessing' | 'fairly_sure' | 'confident';
    lastEvidenceAt: number;
    slug: string;
    status: 'leading' | 'supporting' | 'seasonal' | 'dormant' | 'not_started' | 'archived';
    beliefLine: string;
    limiter: string | null;
    trackingMetric: string | null;
    title: string;
    updatedAt: number;
  }>;
  beliefs: Array<{
    _id: string;
    key: string;
    scope: string;
    statement: string;
    confidence: 'guessing' | 'fairly_sure' | 'confident';
    source: string;
    updatedAt: number;
  }>;
  journeySnapshot: {
    _id: string;
    createdAt: number;
    currentState: unknown;
    renderedContext: string;
    trajectory: unknown;
    trigger: string;
    watchouts: string[];
  } | null;
  recentMessages: Array<{
    _id: string;
    completedAt: number | null;
    content: string;
    createdAt: number;
    role: 'user' | 'assistant';
    source: string;
    status: string;
  }>;
};

const convexCloudUrl = import.meta.env.VITE_CONVEX_URL as string | undefined;

export const convexSiteUrl = convexSiteUrlFrom(convexCloudUrl);

export async function controlPanelRequest<T>(
  adminSecret: string,
  action: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  if (!convexSiteUrl) {
    throw new Error('Missing VITE_CONVEX_URL. Run through make control-panel so Reed env is loaded.');
  }
  const response = await fetch(`${convexSiteUrl}/control-panel`, {
    body: JSON.stringify({ action, ...args }),
    headers: {
      Authorization: `Bearer ${adminSecret}`,
      'Content-Type': 'application/json',
    },
    method: 'POST',
  });
  const payload = await response.json().catch(() => null) as { error?: unknown } | null;
  if (!response.ok) {
    const message = payload && typeof payload.error === 'string'
      ? payload.error
      : `Control panel request failed (${response.status}).`;
    throw new Error(message);
  }
  return payload as T;
}

function convexSiteUrlFrom(cloudUrl: string | undefined) {
  if (!cloudUrl) return null;
  if (cloudUrl.includes('.convex.cloud')) return cloudUrl.replace('.convex.cloud', '.convex.site').replace(/\/$/, '');
  try {
    const url = new URL(cloudUrl);
    if (url.port === '3210') {
      url.port = '3211';
      return url.toString().replace(/\/$/, '');
    }
  } catch {
    return null;
  }
  return null;
}
