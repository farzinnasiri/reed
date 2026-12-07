import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ReedIconButton } from '@/components/ui/reed-icon-button';
import { ReedText } from '@/components/ui/reed-text';
import * as haptics from '@/design/haptics';
import { useReedTheme } from '@/design/provider';
import { MAX_COACH_NOTES_LENGTH } from '@/domains/profile/onboarding';
import { isDictationSupported } from '@/lib/speech/dictation-support';
import { SpeechFeedback } from '@/lib/speech/speech-feedback';
import { useSpeechDraft } from '@/lib/speech/use-speech-draft';
import { Field, Heading } from './controls';
import { useOnboardingReed } from './reed-context';
import type { StepProps } from './step-props';

export function NotesStep({ draft, update, editing }: StepProps) {
  const { theme } = useReedTheme();
  const { setAnswerPending, setListening } = useOnboardingReed();
  const [limitReached, setLimitReached] = useState(false);
  const receiveDraft = useCallback((text: string) => {
    update({ notes: text });
  }, [update]);
  const voice = useSpeechDraft('onboarding_notes', () => {}, {
    destinationId: editing ? 'profile-coach-notes' : 'onboarding-coach-notes',
    initialText: draft.notes, maxLength: MAX_COACH_NOTES_LENGTH, separator: '\n', onDraftChange: receiveDraft,
  });
  const recording = voice.state.status === 'listening';
  const transcribing = voice.state.status === 'transcribing';
  useEffect(() => {
    setAnswerPending(voice.state.blocked);
    setListening(recording);
    return () => { setAnswerPending(false); setListening(false); };
  }, [recording, voice.state.blocked, setAnswerPending, setListening]);

  return <>
    <Heading title="Anything else I should know as your coach?" />
    <Field editable={voice.state.loaded} accessibilityLabel="Anything else for your coach" multiline maxLength={MAX_COACH_NOTES_LENGTH} value={draft.notes} placeholder="Anything you’d like to add…" onChangeText={text => { update({ notes: text }); voice.changeText(text); setLimitReached(text.length >= MAX_COACH_NOTES_LENGTH); }} />
    {isDictationSupported() ? <View style={styles.voice}>
      <ReedText tone="secondary" variant="caption" accessibilityLiveRegion="polite">{recording ? 'Listening. Tap to finish.' : transcribing ? 'Transcribing…' : 'Or tell me.'}</ReedText>
      <ReedIconButton accessibilityLabel={recording ? 'Finish recording' : 'Record a voice note'} disabled={!recording && !voice.state.canStart} onPress={() => { haptics.selection(); void (recording ? voice.stop() : voice.start()); }}>
        <Ionicons name={recording ? 'stop' : 'mic-outline'} size={22} color={String(recording ? theme.colors.dangerInk : theme.colors.accentInk)} />
      </ReedIconButton>
    </View> : null}
    <SpeechFeedback state={voice.state} retry={id => void voice.retry(id)} discard={id => void voice.discard(id)} retryStorage={() => void voice.retryStorage()} />
    {limitReached ? <ReedText tone="muted" variant="caption">Note limit reached.{isDictationSupported() ? ' Dictated text that will not fit is kept separately.' : ''}</ReedText> : null}
  </>;
}
const styles = StyleSheet.create({
  voice: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 12 },
});
