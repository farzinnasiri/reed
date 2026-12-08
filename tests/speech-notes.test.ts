import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { platformModule } from './helpers/platform-module';
const dom = new JSDOM('<div id="root"></div>');
Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });

test('session notes clear their recovered draft only after an explicit successful save acknowledgement', async () => {
  let accepted = false; let resets = 0; let change!: (text: string) => void;
  const container = ({ children }: { children?: ReactNode }) => createElement('div', null, children);
  const { WorkoutSessionNotesSheet } = platformModule<typeof import('../components/workout/workout-session-notes-sheet')>('components/workout/workout-session-notes-sheet.tsx', {
    '@expo/vector-icons/Ionicons': () => null,
    'react-native': { Platform: { OS: 'ios' }, StyleSheet: { create: (value: unknown) => value }, View: container },
    '@/components/ui/focus': { bareInputStyle: {}, blurActiveElementOnWeb() {} },
    '@/components/ui/reed-sheet': { ReedSheet: container },
    '@/components/ui/reed-sheet-header': { ReedSheetHeader: ({ title }: { title: ReactNode }) => createElement('div', null, title), ReedSheetCloseButton: () => null },
    '@/components/ui/reed-text': { ReedText: container },
    '@/components/ui/reed-icon-button': { ReedIconButton: () => null },
    '@/components/ui/reed-sheet-input': { ReedSheetTextInput: ({ onChangeText }: { onChangeText: (text: string) => void }) => { change = onChangeText; return null; } },
    '@/components/ui/reed-button': { ReedButton: ({ label, disabled, onPress }: { label: string; disabled: boolean; onPress: () => void }) => createElement('button', { disabled, onClick: onPress }, label) },
    '@/design/provider': { useReedTheme: () => ({ theme: { colors: {}, spacing: {}, typography: { body: {} } } }) },
    '@/design/system': { reedRadii: {} },
    '@/lib/speech/speech-feedback': { SpeechFeedback: () => null },
    '@/lib/speech/use-speech-draft': { useSpeechDraft: () => ({ state: { status: 'idle', loaded: true, blocked: false }, changeText() {}, canSend: () => true, reset: async () => { resets++; }, retry() {}, discard() {}, retryStorage() {} }) },
  });
  const root = createRoot(document.getElementById('root')!);
  await act(async () => root.render(createElement(WorkoutSessionNotesSheet, { sessionId: 'synthetic-session', initialNotes: 'initial', isOpen: true, onClose() {}, onSave: async () => accepted })));
  await act(async () => change('edited note'));
  await act(async () => { document.querySelector('button')!.click(); });
  assert.equal(resets, 0);
  accepted = true;
  await act(async () => { document.querySelector('button')!.click(); });
  assert.equal(resets, 1);
  await act(async () => root.unmount());
});
