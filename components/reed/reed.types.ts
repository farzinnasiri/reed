import type { ReedUi } from '@/reed-engine/ui/types';
import type { MessageReaction } from '@/domains/reed/reactions';
import type { Doc } from '@/convex/_generated/dataModel';

export type ComposerSource = 'quick-action' | 'typed' | 'voice';
type MessageStatus = 'failed' | 'pending' | 'sent';
export type VoiceComposerStatus = import('@/lib/speech/use-speech-draft').SpeechDraftStatus | 'ready';

export type ReedSurfaceProps = {
  displayName: string;
  /** Called once an `openPulse` request has been acted on, so the route can clear it. */
  onPulseOpened: () => void;
  /** Called once an `openYou` request has been acted on, so the route can clear it. */
  onYouOpened: () => void;
  /** Home was opened with the Pulse expanded (`/progress`, a push notification). */
  openPulse: boolean;
  /** Home was opened with the You sheet presented (`/you`, `/settings`, a push notification). */
  openYou: boolean;
};

export type ReedQuickAction = {
  id: string;
  label: string;
  prompt: string;
  sortOrder: number;
};

type ReedDraftAttachmentStatus = 'preparing' | 'ready' | 'failed';

export type ReedDraftAttachment = {
  error?: string;
  height?: number;
  id: string;
  name: string;
  size?: number;
  status: ReedDraftAttachmentStatus;
  storageId?: string;
  uri: string;
  width?: number;
};

export type ReedRelatedSession = {
  manualDurationSeconds?: number;
  endedAt: number;
  exerciseCount: number;
  sessionId: string;
  startedAt: number;
};

// A typed widget Reed attached to a message (BE-5). It holds references only; the data it shows is live.
export type ReedWidget = Doc<'reedMessages'>['widget'];

export type ReedMessage = {
  reaction?: MessageReaction;
  /** The owner marked this reply as off (an eval case), with their correction if they wrote one. */
  offFlag?: { note: string | null };
  attachments?: Array<{
    id: string;
    mediaType: 'image/jpeg';
    status: 'pending' | 'analyzed' | 'failed';
    url: string;
  }>;
  createdAt: number;
  completedAt?: number;
  chapterId?: string;
  id: string;
  isAgentThinkingMessage?: boolean;
  // Reed wrote this without a prompt (after a session, or a check-in).
  isCoachNote?: boolean;
  /** Handed to Reed from outside the chat (Settings), e.g. notes from another assistant. */
  isShared?: boolean;
  relatedSession?: ReedRelatedSession | null;
  // Follow-up answers Reed offers for its question (at most three).
  replies?: string[];
  replyRecovery?: Doc<'reedMessages'>['replyRecovery'];
  /** TEMP: alternative final replies, with one shared thinker/tool run. */
  role: 'assistant' | 'user';
  serverId?: string;
  source: ComposerSource;
  status: MessageStatus;
  text: string;
  widget?: ReedWidget;
  // A small interface Reed composed for this message (choices, a slider, numbers).
  ui?: ReedUi;
};

export type VoiceComposerState = Partial<import('@/lib/speech/use-speech-draft').SpeechDraftState> & {
  error?: string | null;
  status: VoiceComposerStatus;
  transcript: string;
  voiceLevel: number;
};
