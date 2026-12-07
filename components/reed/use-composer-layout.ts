import { useState } from 'react';
import { resolveComposerLayout } from './composer-layout';

export function useComposerLayout(focused: boolean, text: string, attachmentCount: number, capture: string | undefined) {
  const capturing = capture === 'starting' || capture === 'recording';
  const [typingWhileCapturing, setTypingWhileCapturing] = useState(false);
  const [previousCapture, setPreviousCapture] = useState(capturing);
  if (previousCapture !== capturing) {
    setPreviousCapture(capturing);
    setTypingWhileCapturing(false);
  }
  const mode = resolveComposerLayout({ focused, text, attachmentCount, capturing,
    typingWhileCapturing: previousCapture === capturing && typingWhileCapturing });
  return { mode, setTypingWhileCapturing };
}
export type ComposerLayout = ReturnType<typeof useComposerLayout>;
