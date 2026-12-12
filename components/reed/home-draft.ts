import type { VoiceComposerState } from './reed.types';

/** A shortcut is allowed to start a draft only after recovery has settled.
 * Read the store again on press: a keystroke can precede the next render. */
export function canStartHomeDraft(
  text: string,
  attachments: number,
  hasReference: boolean,
  voice: Pick<VoiceComposerState, 'loaded' | 'status' | 'storageError'>,
) {
  return !text && !attachments && !hasReference &&
    voice.loaded === true && voice.status === 'idle' && !voice.storageError;
}
