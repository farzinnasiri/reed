import assert from 'node:assert/strict';
import test from 'node:test';
import { createPermissionCoordinator, type PermissionSnapshot } from '../lib/permission-coordinator';
import { permissionPromptCopy, type PermissionPrompt, type PermissionPromptChoice } from '../lib/permission-prompts';
import { platformModule } from './helpers/platform-module';

const granted = { granted: true, canAskAgain: true, status: 'granted' };
const fresh = { granted: false, canAskAgain: true, status: 'undetermined' };
const denied = { granted: false, canAskAgain: true, status: 'denied' };
const blocked = { granted: false, canAskAgain: false, status: 'denied' };

function fixture(snapshot: PermissionSnapshot = fresh, choice: PermissionPromptChoice = 'cancel') {
  let current = snapshot;
  let result = granted;
  let active = true;
  let requests = 0, reads = 0, settings = 0;
  const prompts: PermissionPrompt[] = [];
  const coordinator = createPermissionCoordinator({
    isActive: () => active,
    openSettings: async () => { settings++; },
    present: async prompt => { prompts.push(prompt); return choice; },
  });
  const adapter = {
    get: async () => { reads++; return current; },
    request: async () => { requests++; current = result; return result; },
    explainRetry: true,
  };
  return { coordinator, adapter, prompts, state: () => ({ requests, reads, settings }),
    set: (value: PermissionSnapshot) => { current = value; },
    requestResult: (value: typeof granted) => { result = value; },
    background: () => { active = false; },
  };
}

test('first feature use requests the OS directly, shares concurrent requests and does not cache grants', async () => {
  const f = fixture();
  assert.deepEqual(f.state(), { requests: 0, reads: 0, settings: 0 });
  const first = f.coordinator.ensure('microphone', f.adapter);
  assert.equal(f.coordinator.ensure('microphone', f.adapter), first);
  assert.equal(await first, true);
  assert.equal(f.state().requests, 1);
  assert.equal(f.prompts.length, 0);
  f.set(blocked); // Revoked in Settings after a previous successful capture.
  assert.equal(await f.coordinator.ensure('microphone', f.adapter), false);
  assert.equal(f.state().requests, 1);
  assert.equal(f.prompts[0].reason, 'blocked');
});

test('denial explains the alternative once without requesting again or sending to Settings', async () => {
  const f = fixture();
  f.requestResult(blocked);
  assert.equal(await f.coordinator.ensure('microphone', f.adapter), false);
  assert.deepEqual(f.prompts.map(p => p.reason), ['denied']);
  assert.equal(f.state().settings, 0);
  assert.equal(f.state().requests, 1);
});

test('retry rationale cancellation leaves the OS untouched; Continue requests once', async () => {
  const f = fixture(denied);
  assert.equal(await f.coordinator.ensure('camera', f.adapter), false);
  assert.equal(f.state().requests, 0);
  const retry = fixture(denied, 'continue');
  assert.equal(await retry.coordinator.ensure('camera', retry.adapter), true);
  assert.equal(retry.state().requests, 1);
  assert.deepEqual(retry.prompts.map(p => p.reason), ['retry']);
});

test('only blocked access offers Settings, returning never captures or requests automatically', async () => {
  const f = fixture(blocked, 'settings');
  assert.equal(await f.coordinator.ensure('camera', f.adapter), false);
  assert.equal(f.state().settings, 1);
  f.set(granted);
  await f.coordinator.recheck();
  assert.equal(f.state().requests, 0);
  assert.equal(f.prompts.length, 1);
  assert.equal(await f.coordinator.ensure('camera', f.adapter), true);
});

test('browser blocked microphone explains site settings without opening native Settings', async () => {
  const f = fixture(blocked, 'settings');
  assert.equal(await f.coordinator.ensure('microphone', { ...f.adapter, browser: true }), false);
  assert.equal(f.state().settings, 0);
  assert.equal(f.state().requests, 0);
  const copy = permissionPromptCopy(f.prompts[0]);
  assert.match(copy.body, /browser's site settings/);
  assert.equal(copy.primary, null);
  assert.equal(copy.cancel, 'Keep typing');
});

test('background work and read-only resume cannot show permission requests', async () => {
  const f = fixture();
  f.background();
  assert.equal(await f.coordinator.ensure('notifications', f.adapter), false);
  await f.coordinator.recheck();
  assert.equal(f.state().requests, 0);
  assert.deepEqual(f.prompts, []);
});

test('different capabilities serialize instead of stacking OS prompts', async () => {
  let finish!: (permission: PermissionSnapshot) => void;
  const f = fixture();
  const first = f.coordinator.ensure('microphone', {
    get: async () => fresh,
    request: () => new Promise(resolve => { finish = resolve; }),
  });
  const camera = f.coordinator.ensure('camera', f.adapter);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.state().requests, 0);
  finish(granted);
  assert.deepEqual(await Promise.all([first, camera]), [true, true]);
  assert.equal(f.state().requests, 1);
});

for (const platform of ['ios', 'android'] as const) {
  test(`${platform} production microphone/camera entry points request only their own capability`, async () => {
    const calls: string[] = [];
    const modules = platformModule<typeof import('../lib/app-permissions')>('lib/app-permissions.ts', {
      'react-native': { Platform: { OS: platform, Version: 36 }, AppState: { currentState: 'active' } },
      'expo-audio': {
        getRecordingPermissionsAsync: async () => fresh,
        requestRecordingPermissionsAsync: async () => { calls.push('microphone'); return granted; },
      },
      'expo-image-picker': {
        getCameraPermissionsAsync: async () => fresh,
        requestCameraPermissionsAsync: async () => { calls.push('camera'); return granted; },
        requestMediaLibraryPermissionsAsync: () => { throw new Error('Unexpected library request'); },
      },
    });
    assert.deepEqual(calls, []);
    assert.equal(await modules.ensureMicrophonePermissionAsync(), true);
    assert.deepEqual(calls, ['microphone']);
    assert.equal(await modules.ensureCameraPermissionAsync(), true);
    assert.deepEqual(calls, ['microphone', 'camera']);
  });
}

test('Android 7-9 camera alone requests legacy write-only storage', async () => {
  const calls: unknown[] = [];
  const modules = platformModule<typeof import('../lib/app-permissions')>('lib/app-permissions.ts', {
    'react-native': { Platform: { OS: 'android', Version: 28 }, AppState: { currentState: 'active' } },
    'expo-audio': {},
    'expo-image-picker': {
      getCameraPermissionsAsync: async () => granted,
      getMediaLibraryPermissionsAsync: async (writeOnly: boolean) => { calls.push(['read', writeOnly]); return fresh; },
      requestMediaLibraryPermissionsAsync: async (writeOnly: boolean) => { calls.push(['request', writeOnly]); return granted; },
    },
  });
  assert.equal(await modules.ensureCameraPermissionAsync(), true);
  assert.deepEqual(calls, [['read', true], ['request', true]]);
});

test('web microphone never invokes Expo status-check fallback; explicit action handles query-unavailable browsers', async () => {
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let requests = 0;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    mediaDevices: { getUserMedia() {} },
    permissions: { query: async () => { throw new Error('Not implemented'); } },
  } });
  try {
    const modules = platformModule<typeof import('../lib/app-permissions')>('lib/app-permissions.ts', {
      'react-native': { Platform: { OS: 'web' }, AppState: { currentState: 'active' } },
      'expo-audio': {
        getRecordingPermissionsAsync: () => { throw new Error('Status getter may prompt'); },
        requestRecordingPermissionsAsync: async () => { requests++; return granted; },
      },
      'expo-image-picker': {},
    });
    assert.equal(requests, 0);
    assert.equal(await modules.ensureMicrophonePermissionAsync(), true);
    assert.equal(requests, 1);
    assert.equal(await modules.ensureCameraPermissionAsync(), true);
    assert.equal(requests, 1);
  } finally {
    if (prior) Object.defineProperty(globalThis, 'navigator', prior);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
});
