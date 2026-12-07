export type ComposerLayoutMode = 'compact' | 'draft' | 'editing' | 'recording';

export function resolveComposerLayout({ focused, text, attachmentCount, capturing, typingWhileCapturing }: {
  focused: boolean; text: string; attachmentCount: number; capturing: boolean; typingWhileCapturing: boolean;
}): ComposerLayoutMode {
  if (capturing && !typingWhileCapturing) return 'recording';
  if (focused || (capturing && typingWhileCapturing)) return 'editing';
  return text.length > 0 || attachmentCount > 0 ? 'draft' : 'compact';
}

/** Native contentSize includes the text container's padding. No character-count wrap estimates. */
export function composerTextHeight({ text, measuredHeight, lineHeight, inset, maxLines, budget }: {
  text: string; measuredHeight: number; lineHeight: number; inset: number; maxLines: number; budget: number;
}) {
  const minimum = lineHeight + inset * 2;
  const maximum = Math.max(minimum, Math.min(lineHeight * maxLines + inset * 2, budget));
  const desired = Math.max(minimum, text.split('\n').length * lineHeight + inset * 2, text ? measuredHeight : 0);
  return { height: Math.min(maximum, desired), maximum };
}

/** All coordinates are local to the stage. */
export function fitTypingMascot(top: number, bottom: number, preferredY: number, diameter = 96) {
  'worklet';
  const room = Math.max(0, bottom - top);
  const size = Math.min(diameter, room);
  return { size, cy: Math.max(top + size / 2, Math.min(bottom - size / 2, preferredY)), visible: room >= 64 };
}

/** Only lift the part still covered by the keyboard; resized hosts already exclude it. */
export function composerKeyboardLift(keyboardHeight: number, screenHeight: number, stageBottom: number, safeBottom: number, clearance = 0) {
  'worklet';
  if (keyboardHeight <= 0) return 0;
  return Math.max(0, stageBottom - (screenHeight - keyboardHeight) - safeBottom) + clearance;
}
