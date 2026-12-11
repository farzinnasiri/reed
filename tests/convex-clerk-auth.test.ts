import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { platformModule } from './helpers/platform-module';

const dom = new JSDOM('<div id="root"></div>');
Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });

function setup(platform: 'web' | 'ios') {
  let appState: ((state: string) => void) | undefined;
  const tokenCalls: unknown[] = [];
  let failToken = false;
  const auth = { isLoaded: true, isSignedIn: true, orgId: null, orgRole: null, sessionId: 'sess_1', sessionClaims: { aud: 'app' } as { aud: string },
    getToken: async (options: unknown) => { tokenCalls.push(options); if (failToken) throw new Error('offline'); return 'synthetic-token'; } };
  const module = platformModule<typeof import('../lib/convex-clerk-auth')>('lib/convex-clerk-auth.ts', {
    '@clerk/expo': { useAuth: () => ({ ...auth, getToken: (options: unknown) => auth.getToken(options) }) },
    'react-native': { Platform: { OS: platform }, AppState: { addEventListener: (_: string, callback: (state: string) => void) => { appState = callback; return { remove() {} }; } } },
  });
  let value!: ReturnType<typeof module.useClerkAuthForConvex>;
  function Probe() { value = module.useClerkAuthForConvex(); return null; }
  const root = createRoot(document.getElementById('root')!);
  return { root, Probe, value: () => value, tokenCalls, auth, foreground: () => appState?.('active'), fail(next: boolean) { failToken = next; } };
}

test('a token that cannot be fetched is waited for, so losing signal never looks like signing out', async () => {
  const h = setup('web');
  await act(async () => h.root.render(createElement(h.Probe)));
  const fetchToken = h.value().fetchAccessToken;
  h.fail(true);
  let token: string | null | undefined;
  const pending = fetchToken({ forceRefreshToken: true }).then(value => { token = value; });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  assert.equal(token, undefined);
  h.fail(false);
  await act(async () => { window.dispatchEvent(new window.Event('online')); await pending; });
  assert.equal(token, 'synthetic-token');
  assert.equal(h.value().fetchAccessToken, fetchToken);
  await act(async () => h.root.unmount());
});

test('unlocking the phone keeps the same token function, which is what keeps the app mounted', async () => {
  const h = setup('ios');
  await act(async () => h.root.render(createElement(h.Probe)));
  const first = h.value().fetchAccessToken;
  await act(async () => { h.foreground(); });
  assert.equal(h.value().fetchAccessToken, first);
  assert.equal(await first({ forceRefreshToken: true }), 'synthetic-token');
  assert.deepEqual(h.tokenCalls.at(-1), { template: 'convex', skipCache: true });
  await act(async () => h.root.unmount());
});

test('signing out ends the wait', async () => {
  const h = setup('ios');
  await act(async () => h.root.render(createElement(h.Probe)));
  h.fail(true);
  const pending = h.value().fetchAccessToken({ forceRefreshToken: false });
  h.auth.isSignedIn = false;
  await act(async () => h.root.render(createElement(h.Probe)));
  await act(async () => { h.foreground(); });
  assert.equal(await pending, null);
  await act(async () => h.root.unmount());
});
