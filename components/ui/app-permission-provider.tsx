import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, Keyboard, Platform, View } from 'react-native';
import { ReedButton } from './reed-button';
import { ReedSheet } from './reed-sheet';
import { ReedText } from './reed-text';
import { useReedTheme } from '@/design/provider';
import { installPermissionPromptPresenter, permissionPromptCopy, type PermissionPrompt, type PermissionPromptChoice } from '@/lib/permission-prompts';
import { appPermissionCoordinator } from '@/lib/permission-runtime';

type Pending = {
  id: number;
  resolve: (choice: PermissionPromptChoice) => void;
  choice: PermissionPromptChoice;
  ready: boolean;
  closingRequested: boolean;
};

/** Own host above both onboarding and the authenticated shell's sheet host. */
export function AppPermissionProvider({ children }: { children: ReactNode }) {
  return <>{children}<BottomSheetModalProvider><PermissionSheet /></BottomSheetModalProvider></>;
}

function PermissionSheet() {
  const { theme } = useReedTheme();
  const [prompt, setPrompt] = useState<(PermissionPrompt & { requestId: number }) | null>(null);
  const [open, setOpen] = useState(false);
  const pending = useRef<Pending | null>(null);
  const focused = useRef(false);
  const nextRequestId = useRef(0);

  useEffect(() => {
    const foreground = AppState.addEventListener('change', state => {
      if (state === 'active') void appPermissionCoordinator.recheck();
    });
    const uninstall = installPermissionPromptPresenter(next => new Promise(resolve => {
      // Never replace a sheet whose promise is still unresolved.
      if (pending.current) { resolve('cancel'); return; }
      Keyboard.dismiss();
      const id = ++nextRequestId.current;
      pending.current = { id, resolve, choice: 'cancel', ready: false, closingRequested: false };
      focused.current = false;
      setPrompt({ ...next, requestId: id });
      setOpen(true);
    }));
    return () => {
      uninstall();
      foreground.remove();
      pending.current?.resolve('cancel');
      pending.current = null;
    };
  }, []);

  const choose = useCallback((choice: PermissionPromptChoice) => {
    const current = pending.current;
    if (!current || current.closingRequested) return;
    current.choice = choice;
    current.closingRequested = true;
    // Gorhom can ignore forceClose while its initial detent is still being
    // measured. Honor early Cancel/Back as soon as the opening has settled.
    if (current.ready) setOpen(false);
  }, []);

  useEffect(() => {
    if (!open || Platform.OS !== 'web') return;
    // The source may itself be a sheet. Only this top explanation should close
    // on Escape; the draft beneath it must remain available.
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        choose('cancel');
      } else if (event.key === 'Tab') {
        const dialog = document.getElementById('reed-permission-dialog');
        const buttons = dialog?.querySelectorAll<HTMLElement>('[role="button"],button');
        if (!buttons?.length) return;
        const first = buttons[0], last = buttons[buttons.length - 1];
        if (!dialog?.contains(document.activeElement) || document.activeElement === dialog ||
          (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus({ preventScroll: true });
        }
      }
    };
    window.addEventListener('keydown', keyboard, true);
    return () => window.removeEventListener('keydown', keyboard, true);
  }, [choose, open]);

  function finishDismiss(id: number) {
    const current = pending.current;
    if (current?.id !== id) return;
    pending.current = null;
    setOpen(false);
    setPrompt(null);
    // Release gorhom's backdrop/focus before requesting or opening Settings.
    current?.resolve(current.choice);
  }
  const copy = prompt ? permissionPromptCopy(prompt) : null;

  const requestId = prompt?.requestId ?? 0;
  return <ReedSheet
    key={requestId}
    open={open}
    onBack={() => choose('cancel')}
    onClosing={() => { if (pending.current?.id === requestId) setOpen(false); }}
    onDismiss={() => finishDismiss(requestId)}
    onSnapIndexChange={index => {
      const current = pending.current;
      if (!current || current.id !== requestId || index < 0) return;
      current.ready = true;
      if (current.closingRequested) setOpen(false);
    }}
    scrollable
  >
    {copy ? <View
      accessibilityViewIsModal
      nativeID="reed-permission-dialog"
      role={Platform.OS === 'web' ? 'dialog' : undefined}
      aria-modal={Platform.OS === 'web' ? true : undefined}
      accessibilityLabel={copy.title}
      tabIndex={Platform.OS === 'web' ? -1 : undefined}
      onLayout={() => {
        if (Platform.OS !== 'web' || focused.current) return;
        const dialog = document.getElementById('reed-permission-dialog');
        if (dialog) { focused.current = true; dialog.focus({ preventScroll: true }); }
      }}
      style={{ gap: theme.spacing.md, paddingTop: theme.spacing.sm }}
    >
      <ReedText accessibilityRole="header" variant="title">{copy.title}</ReedText>
      <ReedText tone="secondary">{copy.body}</ReedText>
      {copy.primary ? <ReedButton label={copy.primary} onPress={() => choose(prompt?.reason === 'retry' ? 'continue' : 'settings')} /> : null}
      <ReedButton label={copy.cancel} variant="secondary" onPress={() => choose('cancel')} />
    </View> : null}
  </ReedSheet>;
}
