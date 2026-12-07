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

test('Convex gets a fresh token function after the browser comes back online, so a reconnect re-authenticates', async () => {
  const h = setup('web');
  await act(async () => h.root.render(createElement(h.Probe)));
  const first = h.value().fetchAccessToken;
  await act(async () => { h.root.render(createElement(h.Probe)); });
  assert.equal(h.value().fetchAccessToken, first, 'an ordinary render keeps the same identity, so Convex does not re-auth needlessly');
  await act(async () => { window.dispatchEvent(new window.Event('online')); });
  assert.notEqual(h.value().fetchAccessToken, first);
  assert.equal(h.value().isAuthenticated, true);
  await act(async () => h.root.unmount());
});

test('returning to the foreground also retries, and token rules match the stock Clerk adapter', async () => {
  const h = setup('ios');
  await act(async () => h.root.render(createElement(h.Probe)));
  const first = h.value().fetchAccessToken;
  await act(async () => { h.foreground(); });
  assert.notEqual(h.value().fetchAccessToken, first);
  assert.equal(await h.value().fetchAccessToken({ forceRefreshToken: true }), 'synthetic-token');
  assert.deepEqual(h.tokenCalls.at(-1), { template: 'convex', skipCache: true });
  h.fail(true);
  assert.equal(await h.value().fetchAccessToken({ forceRefreshToken: false }), null, 'a failed fetch reports no token instead of throwing');
  await act(async () => h.root.unmount());
});
