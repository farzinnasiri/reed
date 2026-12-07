import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement, type ReactNode } from 'react';
import { JSDOM } from 'jsdom';
import { createPushDeviceLifecycle } from '../lib/push-device-lifecycle';
import { platformModule } from './helpers/platform-module';

const dom = new JSDOM('<!doctype html><div id="root"></div>');
Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
const granted = { granted: true, canAskAgain: true, status: 'granted' };
const denied = { granted: false, canAskAgain: true, status: 'undetermined' };
const event = { set() {}, end() {}, fail() {} };

function notificationModules(platform: 'android' | 'ios' = 'android') {
  let permission: Record<string, unknown> = denied;
  const calls: string[] = [];
  const sdk = {
    AndroidImportance: { MAX: 5, DEFAULT: 3 }, AndroidNotificationVisibility: { PUBLIC: 1 },
    SchedulableTriggerInputTypes: { TIME_INTERVAL: 'timeInterval' },
    getPermissionsAsync: async () => { calls.push('check'); return permission; },
    requestPermissionsAsync: async () => { calls.push('request'); permission = granted; return granted; },
    setNotificationHandler() {},
    setNotificationChannelAsync: async () => { calls.push('channel'); },
    scheduleNotificationAsync: async () => { calls.push('schedule'); return 'rest'; },
    getExpoPushTokenAsync: async () => { calls.push('token'); return { data: 'ExponentPushToken[test]' }; },
    addNotificationResponseReceivedListener() {},
    cancelScheduledNotificationAsync: async () => {}, dismissNotificationAsync: async () => {},
  };
  const mocks = {
    'react-native': { Platform: { OS: platform }, AppState: { currentState: 'active' } },
    'expo-notifications': sdk,
    'expo-constants': { expoConfig: { extra: { eas: { projectId: 'test-project' } } } },
    'expo-application': { nativeApplicationVersion: 'test' },
    'expo-secure-store': { getItemAsync: async () => 'test-install' },
    'expo-router': { router: {} },
    '@/components/home/app-routes': {},
    '@/lib/client-observability': { startClientWideEvent: () => event },
  };
  return { calls, mocks, set: (value: Record<string, unknown>) => { permission = value; } };
}

test('push startup/rotation checks only; explicit enable requests and creates channel before OS prompt/token', async () => {
  const f = notificationModules();
  const { registerPushDeviceAsync } = platformModule<typeof import('../lib/push-notifications')>('lib/push-notifications.ts', f.mocks);
  let registered = 0;
  const options = { disableDevice: async () => null, registerDevice: async () => { registered++; return null; } };
  assert.equal(await registerPushDeviceAsync(options), 'permission_denied');
  assert.equal(await registerPushDeviceAsync(options), 'permission_denied');
  assert.equal(f.calls.includes('request'), false);
  assert.equal(f.calls.includes('token'), false);
  assert.equal(await registerPushDeviceAsync({ ...options, requestPermission: true }), 'registered');
  assert.equal(f.calls.filter(c => c === 'request').length, 1);
  assert.ok(f.calls.indexOf('channel') < f.calls.indexOf('request'));
  assert.ok(f.calls.indexOf('request') < f.calls.indexOf('token'));
  assert.equal(registered, 1);
  f.set({ ...denied, status: 'denied', canAskAgain: false });
  assert.equal(await registerPushDeviceAsync(options), 'permission_denied');
  assert.equal(f.calls.filter(c => c === 'request').length, 1);
});

test('scheduling/restoration cannot prompt; a new grant/revocation is observed without process restart', async () => {
  const f = notificationModules();
  const alerts = platformModule<typeof import('../lib/background-alerts')>('lib/background-alerts.ts', f.mocks);
  const definition = { androidChannelId: 'test', androidChannelName: 'Rest', sound: null,
    buildContent: () => ({ title: 'Rest', body: 'Done' }) };
  const schedule = () => alerts.scheduleBackgroundAlertAsync({ definition, fireAt: Date.now() + 60_000, payload: {} });
  assert.equal((await schedule()).status, 'permission_denied');
  assert.equal(await alerts.showImmediateBackgroundAlertAsync({ definition, payload: {} }), null);
  assert.equal(f.calls.includes('request'), false);
  f.set(granted);
  assert.equal((await schedule()).status, 'scheduled');
  f.set(denied);
  assert.equal((await schedule()).status, 'permission_denied');
  assert.equal(f.calls.filter(c => c === 'request').length, 0);
});

for (const authorization of [2, 3, 4]) {
  test(`iOS notification authorization ${authorization} preserves existing delivery without a prompt`, async () => {
    const f = notificationModules('ios');
    f.set({ ...denied, ios: { status: authorization } });
    const alerts = platformModule<typeof import('../lib/background-alerts')>('lib/background-alerts.ts', f.mocks);
    assert.equal(await alerts.getAppNotificationPermissionStatusAsync(), 'granted');
    assert.equal(await alerts.requestAppNotificationPermissionsAsync(), 'granted');
    assert.equal(f.calls.includes('request'), false);
  });
}

test('push lifecycle distinguishes opt-in from passive registration and preserves logout serialization', async () => {
  const requests: boolean[] = [];
  const owner = createPushDeviceLifecycle({
    register: async (request = false) => { requests.push(request); return 'registered'; },
    disable: async () => {},
  });
  await owner.register();
  await owner.enable();
  await owner.disable('logout');
  await owner.register();
  assert.deepEqual(requests, [false, true]);
});

test('photo/file actions launch system pickers despite denied/limited library access, handle cancel and errors', async () => {
  const { createRoot } = await import('react-dom/client');
  let cameraAllowed = false, fail = false;
  const calls: string[] = [];
  const canceled = { canceled: true, assets: null };
  const { useReedAttachments } = platformModule<typeof import('../components/reed/use-reed-attachments')>('components/reed/use-reed-attachments.ts', {
    'react-native': { Platform: { OS: 'ios' } },
    'convex/react': { useMutation: () => async () => {} },
    '@/convex/_generated/api': { api: { reed: {} } },
    '@/lib/app-permissions': { ensureCameraPermissionAsync: async () => cameraAllowed },
    'expo-image-picker': {
      UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'compatible' },
      launchCameraAsync: async () => { calls.push('camera'); return canceled; },
      launchImageLibraryAsync: async () => { calls.push('photos'); if (fail) throw new Error('Picker error'); return canceled; },
      requestMediaLibraryPermissionsAsync: () => { throw new Error('Broad access must not be requested'); },
    },
    'expo-document-picker': { getDocumentAsync: async () => { calls.push('files'); return canceled; } },
    'expo-file-system': { File: class {} }, 'expo/fetch': {}, 'expo-image-manipulator': {},
    '@/design/haptics': {}, '@/lib/client-observability': {},
  });
  let attachments!: ReturnType<typeof useReedAttachments>;
  function Harness() { attachments = useReedAttachments(); return null; }
  const root = createRoot(document.getElementById('root')!);
  await act(async () => root.render(createElement(Harness)));
  await act(async () => { await attachments.attachFromCamera(); });
  assert.deepEqual(calls, []);
  await act(async () => { await attachments.attachFromLibrary(); await attachments.attachFromFiles(); });
  assert.deepEqual(calls, ['photos', 'files']);
  assert.equal(attachments.lastError, null);
  assert.equal(attachments.editingImage, null);
  cameraAllowed = true;
  await act(async () => { await attachments.attachFromCamera(); });
  assert.equal(calls.at(-1), 'camera');
  fail = true;
  await act(async () => { await attachments.attachFromLibrary(); });
  assert.match(attachments.lastError!, /Try Photos or Files/);
  await act(async () => root.unmount());
});

test('permission provider mounts without prompts, waits for dismissal, reopens once and releases input focus', async () => {
  const { createRoot } = await import('react-dom/client');
  let presenter!: (prompt: { kind: string; reason: string }) => Promise<string>;
  let sheet: { open: boolean; onDismiss: () => void; onSnapIndexChange: (index: number) => void };
  let keyboardDismissals = 0;
  const { AppPermissionProvider } = platformModule<typeof import('../components/ui/app-permission-provider')>('components/ui/app-permission-provider.tsx', {
    'react-native': {
      Platform: { OS: 'web' },
      AppState: { addEventListener: () => ({ remove() {} }) },
      Keyboard: { dismiss: () => { keyboardDismissals++; } },
      View: ({ children }: { children: ReactNode }) => createElement('div', {}, children),
    },
    '@gorhom/bottom-sheet': { BottomSheetModalProvider: ({ children }: { children: ReactNode }) => children },
    '@/design/provider': { useReedTheme: () => ({ theme: { spacing: { sm: 12, md: 16 } } }) },
    '@/lib/permission-runtime': { appPermissionCoordinator: { recheck: async () => {} } },
    '@/lib/permission-prompts': {
      installPermissionPromptPresenter: (value: typeof presenter) => { presenter = value; return () => {}; },
      permissionPromptCopy: () => ({ title: 'Dictate', body: 'Keep typing instead.', primary: 'Open settings', cancel: 'Keep typing' }),
    },
    [process.cwd() + '/components/ui/reed-text.tsx']: { ReedText: ({ children }: { children: ReactNode }) => createElement('span', {}, children) },
    [process.cwd() + '/components/ui/reed-button.tsx']: { ReedButton: ({ label, onPress }: { label: string; onPress: () => void }) => createElement('button', { onClick: onPress }, label) },
    [process.cwd() + '/components/ui/reed-sheet.tsx']: { ReedSheet: (props: typeof sheet & { children: ReactNode }) => { sheet = props; return props.open ? createElement('div', { role: 'dialog' }, props.children) : null; } },
  });
  const root = createRoot(document.getElementById('root')!);
  await act(async () => root.render(createElement(AppPermissionProvider, null, createElement('input', { id: 'draft' }))));
  assert.equal(document.querySelectorAll('[role=dialog]').length, 0);
  assert.equal(keyboardDismissals, 0);
  let settled = false;
  let result!: Promise<string>;
  await act(async () => { result = presenter({ kind: 'microphone', reason: 'blocked' }).then(value => { settled = true; return value; }); });
  assert.equal(document.querySelectorAll('[role=dialog]').length, 1);
  await act(async () => { document.querySelectorAll('button')[1].click(); });
  assert.equal(sheet!.open, true, 'early Cancel waits for the measured opening detent');
  await act(async () => sheet.onSnapIndexChange(0));
  assert.equal(sheet!.open, false);
  assert.equal(settled, false, 'OS work must wait for gorhom onDismiss');
  const previousDismiss = sheet!.onDismiss;
  await act(async () => sheet.onDismiss());
  assert.equal(await result, 'cancel');
  (document.getElementById('draft') as HTMLInputElement).focus();
  assert.equal(document.activeElement?.id, 'draft');
  await act(async () => { result = presenter({ kind: 'microphone', reason: 'blocked' }); });
  assert.equal(document.querySelectorAll('[role=dialog]').length, 1);
  await act(async () => previousDismiss());
  assert.equal(sheet!.open, true, 'a previous request cannot close a newer explanation');
  assert.equal(document.querySelectorAll('[role=dialog]').length, 1);
  await act(async () => root.unmount());
  assert.equal(await result, 'cancel');
});
