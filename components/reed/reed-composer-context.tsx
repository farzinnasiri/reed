import { createContext, useCallback, useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { useAuth } from '@clerk/expo';
import { createComposerDraft } from '@/lib/composer-draft';
import { useSpeechDraft } from '@/lib/speech/use-speech-draft';
import { QuoteTargetProvider } from './quote-target';
import { useReedAttachments } from './use-reed-attachments';

function useComposerOwner() {
  const { userId } = useAuth();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const store = useMemo(() => createComposerDraft(), [userId]);
  const { subscribe, getSnapshot } = store;
  const attachments = useReedAttachments();
  const receiveDraft = useCallback((text: string, source: 'typed' | 'voice') => {
    store.replace(text, source);
  }, [store]);
  const speech = useSpeechDraft('chat', () => {}, { destinationId: 'reed-composer', onDraftChange: receiveDraft });
  const { changeText } = speech;
  const replace = useCallback((text: string, source: 'typed' | 'voice') => {
    changeText(text, source);
    store.replace(text, source);
  }, [changeText, store]);
  const { voiceLevel, ...semanticState } = speech.state;
  // Metering has its own context; semantic changes update both composer surfaces.
  const voice = useMemo(() => ({ ...speech, state: { ...semanticState, voiceLevel: 0 } }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [speech.start, speech.stop, speech.reset, speech.retry, speech.discard, speech.resolveOverflow, speech.retryStorage, speech.retryUnresolved, speech.changeText, speech.canSend,
      semanticState.status, semanticState.error, semanticState.capture, semanticState.blocked, semanticState.canStart, semanticState.elapsedMs,
      semanticState.warning, semanticState.loaded, semanticState.storageError, semanticState.saving, semanticState.notice, semanticState.jobs, semanticState.quiet, semanticState.silentClips]);
  const owner = useMemo(
    () => ({
      getSnapshot,
      replace,
      subscribe,
      attachments,
      voice,
    }),
    [attachments, getSnapshot, replace, subscribe, voice],
  );
  return { owner, voiceLevel };
}
const VoiceLevelContext = createContext(0);
export function useComposerVoiceLevel() { return useContext(VoiceLevelContext); }
const Context = createContext<ReturnType<typeof useComposerOwner>['owner'] | null>(null);
export function ReedComposerDraftProvider({ children }: { children: ReactNode }) {
  const { owner, voiceLevel } = useComposerOwner();
  return <Context.Provider value={owner}><VoiceLevelContext.Provider value={voiceLevel}><QuoteTargetProvider>{children}</QuoteTargetProvider></VoiceLevelContext.Provider></Context.Provider>;
}
/** All editors subscribe to the same authoritative draft. */
export function useSharedComposerDraft() {
  const owner = useContext(Context);
  if (!owner) throw new Error('Reed composer must be inside the authenticated app shell.');
  const seed = useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getSnapshot);
  return { ...owner, seed };
}
