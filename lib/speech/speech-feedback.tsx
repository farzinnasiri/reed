import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { ReedButton } from '@/components/ui/reed-button';
import { ReedText } from '@/components/ui/reed-text';
import type { SpeechDraftState } from './use-speech-draft';

type SpeechFeedbackProps = {
  state: Partial<SpeechDraftState>;
  retry: (id: string) => void;
  discard: (id: string) => void;
  retryStorage?: () => void;
};
/** Recovery controls only. Recording presentation remains owned by the surrounding editor. */
export function SpeechFeedback({ state, retry, discard, retryStorage }: SpeechFeedbackProps) {
  const [copyMessage, setCopyMessage] = useState<string | null>(null);
  const jobs = state.jobs ?? [];
  const failures = jobs.filter(job => job.status === 'failed' || job.status === 'overflow');
  const pending = jobs.filter(job => job.status !== 'failed' && job.status !== 'overflow');
  const recording = state.capture === 'recording';
  return <View>
    {recording ? <ReedText variant="caption" tone="secondary">
      {formatTime(state.elapsedMs ?? 0)}{state.warning === 'ending' ? ` · Ends in ${Math.ceil((state.remainingMs ?? 0) / 1000)}s` : ''}
    </ReedText> : null}
    {state.warning && recording ? <ReedText variant="caption" accessibilityLiveRegion="polite" tone="secondary">
      {state.warning === 'ending' ? 'Recording ends at 10:30. Finish your thought.' : 'Five minutes recorded. You can finish this thought and start another clip.'}
    </ReedText> : null}
    {state.capture === 'starting' || state.capture === 'finalizing' ? <ReedText variant="caption" tone="muted">{state.capture === 'starting' ? 'Opening microphone…' : 'Keeping your recording…'}</ReedText> : null}
    {pending.length ? <ReedText variant="caption" accessibilityLiveRegion="polite" tone="muted">{pending.length} {pending.length === 1 ? 'clip pending' : 'clips pending'}. You can keep typing or record another clip. Send waits for every clip.</ReedText> : null}
    {state.notice ? <ReedText variant="caption" tone="secondary" accessibilityLiveRegion="polite">{state.notice}</ReedText> : null}
    {state.error && !state.storageError && !failures.length ? <ReedText variant="caption" tone="danger" accessibilityLiveRegion="polite">{state.error}</ReedText> : null}
    {state.storageError ? <View>
      <ReedText variant="caption" tone="danger" accessibilityLiveRegion="polite">{state.storageError}</ReedText>
      <ReedButton label="Retry saving on device" variant="quiet" onPress={retryStorage} />
    </View> : null}
    {failures.map(job => <View key={job.id}>
      <ReedText variant="caption" tone="danger" accessibilityLiveRegion="polite">Clip {job.sequence + 1}: {job.error}</ReedText>
      {job.status === 'overflow' && job.result ? <>
        <ScrollView style={{ maxHeight: 120 }}><ReedText selectable variant="body">{job.result.rawText ?? job.result.text}</ReedText></ScrollView>
        <ReedButton label="Copy full transcript" variant="quiet" onPress={() => {
          void Clipboard.setStringAsync(job.result!.rawText ?? job.result!.text).then(() => setCopyMessage('Full transcript copied. Edit the note above, then discard this clip when ready.'), () => setCopyMessage('Could not copy. The full transcript is still kept here.'));
        }} />
      </> : <ReedButton label={`Retry clip ${job.sequence + 1}`} variant="quiet" onPress={() => retry(job.id)} />}
      <ReedButton label={`Discard clip ${job.sequence + 1}`} variant="quiet" onPress={() => discard(job.id)} />
    </View>)}
    {copyMessage ? <ReedText variant="caption" tone="secondary" accessibilityLiveRegion="polite">{copyMessage}</ReedText> : null}
  </View>;
}
function formatTime(ms: number) { const seconds = Math.floor(ms / 1000); return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`; }
