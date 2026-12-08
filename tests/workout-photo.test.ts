import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { platformModule } from './helpers/platform-module';
import { themeForAccent } from '../design/system';
import type { Id } from '../convex/_generated/dataModel';

const dom = new JSDOM('<!doctype html><div id="root"></div>');
Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });

test('workout photos request camera access on action, retain an edited photo on failure, and retry without uploading twice', async () => {
  let permission = false;
  let permissionRequests = 0;
  let cameraCalls = 0;
  let uploads = 0;
  let saves = 0;
  const feedback: string[] = [];
  const busyStates: boolean[] = [];
  let saved: { url: string } | null = null;
  let useImage: ((image: { uri: string; width: number; height: number }) => void) | undefined;
  const api = { sessionPhotos: { get: 'get', generateUploadUrl: 'url', save: 'save', remove: 'remove' } };
  const { WorkoutPhoto } = platformModule<typeof import('../components/workout/workout-photo')>('components/workout/workout-photo.tsx', {
    'react-native': {
      Platform: { OS: 'ios' },
      View: ({ children }: { children: ReactNode }) => createElement('div', null, children),
      Image: ({ source }: { source: { uri: string } }) => createElement('img', { src: source.uri }),
      ActivityIndicator: () => createElement('span', null, 'Working'),
    },
    '@expo/vector-icons/Ionicons': () => null,
    'expo-image-picker': {
      launchCameraAsync: async () => { cameraCalls++; return { canceled: false, assets: [{ uri: 'file://original', width: 100, height: 100 }] }; },
      launchImageLibraryAsync: async () => ({ canceled: true }),
      UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'compatible' },
    },
    '@/convex/_generated/api': { api },
    '@/lib/client-observability': { startClientWideEvent: () => ({ end() {}, fail() {} }) },
    '@/design/haptics': { saved: () => { feedback.push('saved'); }, warning: () => { feedback.push('warning'); } },
    'convex/react': {
      useQuery: () => saved,
      useMutation: (name: string) => async () => {
        if (name === 'url') return 'upload-url';
        if (name === 'save') { if (++saves === 1) throw new Error('offline'); saved = { url: 'https://example.test/saved.jpg' }; }
      },
    },
    '@/lib/app-permissions': { ensureCameraPermissionAsync: async () => { permissionRequests++; return permission; } },
    '@/design/provider': { useReedTheme: () => ({ theme: themeForAccent('blue') }) },
    '@/components/ui/reed-text': { ReedText: ({ children }: { children: ReactNode }) => createElement('span', null, children) },
    '@/components/ui/reed-button': { ReedButton: ({ label, disabled, onPress }: { label: string; disabled?: boolean; onPress: () => void }) => createElement('button', { disabled, onClick: onPress }, label) },
    '@/components/reed/reed-image-editor': { ReedImageEditor: ({ visible, onUseImage }: { visible: boolean; onUseImage: typeof useImage }) => { useImage = visible ? onUseImage : undefined; return null; } },
    '@/components/reed/use-reed-attachments': {
      compressToJpeg: async (photo: unknown) => photo,
      getReadableJpeg: async () => new Blob(['jpeg']),
      uploadJpeg: async () => { uploads++; return { storageId: 'photo-storage' }; },
    },
  });
  const root = createRoot(document.getElementById('root')!);
  const onBusyChange = (busy: boolean) => busyStates.push(busy);
  await act(async () => root.render(createElement(WorkoutPhoto, { sessionId: 'session' as Id<'liveSessions'>, onBusyChange })));
  const click = async (label: string) => {
    const button = Array.from(document.querySelectorAll('button')).find(item => item.textContent === label);
    assert.ok(button, label);
    await act(async () => button.click());
  };
  assert.equal(permissionRequests, 0);
  await click('Take photo');
  assert.equal(permissionRequests, 1);
  assert.equal(cameraCalls, 0);
  permission = true;
  await click('Take photo');
  assert.equal(cameraCalls, 1);
  assert.ok(useImage);
  assert.equal(busyStates.at(-1), true, 'finishing is held while the edit is unresolved');
  await act(async () => useImage!({ uri: 'file://cropped', width: 80, height: 60 }));
  assert.match(document.body.textContent ?? '', /Could not save your workout photo/);
  assert.deepEqual(feedback, ['warning'], 'a failed save is felt');
  assert.equal(document.querySelector('img')?.getAttribute('src'), 'file://cropped');
  assert.equal(busyStates.at(-1), true, 'the unsaved photo must be retried or discarded');
  await click('Retry photo');
  assert.equal(uploads, 1);
  assert.equal(saves, 2);
  assert.equal(busyStates.at(-1), false);
  assert.equal(document.querySelector('img')?.getAttribute('src'), 'https://example.test/saved.jpg');
  assert.deepEqual(feedback, ['warning', 'saved'], 'the retried save confirms once');
  await act(async () => root.unmount());
});
