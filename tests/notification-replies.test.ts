import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { platformModule } from './helpers/platform-module';

type Sent = { clientNonce: string; content: string };
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

function phone(os: 'android' | 'ios', { native = true, waiting = [] as { id: string; profileId: string; text: string }[] } = {}) {
  let categories: unknown[][] = [];
  let toForeground: ((state: string) => void) | undefined;
  let respond: ((response: unknown) => void) | undefined;
  let opened: unknown = null;
  const sent: Sent[] = [];
  let online = true;
  const { startNotificationReplies } = platformModule<typeof import('../lib/notification-replies')>('lib/notification-replies.ts', {
    'react-native': { Platform: { OS: os }, AppState: { addEventListener: (_: string, f: (state: string) => void) => { toForeground = f; return { remove() {} }; } } },
    'expo-notifications': {
      setNotificationCategoryAsync: async (...args: unknown[]) => { categories = [...categories, args]; },
      addNotificationResponseReceivedListener: (f: (response: unknown) => void) => { respond = f; return { remove() {} }; },
      getLastNotificationResponse: () => opened,
      clearLastNotificationResponse: () => { opened = null; },
      dismissNotificationAsync: async () => {},
    },
    '@/modules/reed-reply': { __esModule: true, default: native && os === 'ios' ? { unsent: () => [...waiting], sent: (id: string) => { waiting = waiting.filter(reply => reply.id !== id); } } : null },
  });
  const start = () => startNotificationReplies({
    profileId: 'me' as never,
    sendMessage: async message => {
      if (!online) throw new Error('offline');
      sent.push(message);
    },
  });
  return {
    start, sent, categories: () => categories, left: () => waiting.map(({ id }) => id),
    setOnline: (value: boolean) => { online = value; },
    openWith: (response: unknown) => { opened = response; },
    foreground: () => toForeground?.('active'), respond: (response: unknown) => respond?.(response),
  };
}

const response = (data: Record<string, string>, userText?: string, actionIdentifier = 'reply') => ({
  actionIdentifier, userText, notification: { request: { identifier: 'n1', content: { data } } },
});

test('iOS replies without opening the app, and what could not be sent goes when it opens', async () => {
  const p = phone('ios', { waiting: [{ id: 'a', profileId: 'me', text: 'Better' }, { id: 'b', profileId: 'someone-else', text: 'Not mine' }] });
  p.setOnline(false);
  p.start();
  await settle();
  assert.deepEqual(p.left(), ['a', 'b']);

  p.setOnline(true);
  p.foreground();
  await settle();
  assert.deepEqual(p.sent.map(({ clientNonce, content }) => ({ clientNonce, content })), [{ clientNonce: 'notification:a', content: 'Better' }]);
  assert.deepEqual(p.left(), ['b']);

  const [id, actions] = p.categories()[0] as [string, { identifier: string; options: object; textInput: object }[]];
  assert.equal(id, 'reed_message');
  assert.deepEqual(actions[0]?.options, { opensAppToForeground: false });
});

test('an iPhone build without the native module gets no Reply button', () => {
  const p = phone('ios', { native: false });
  p.start();
  assert.equal(p.categories().length, 0);
});

test('Android opens the app to send, including when the reply is what opened it', async () => {
  const p = phone('android');
  p.openWith(response({ profileId: 'me', replyId: 'a' }, ' Better '));
  p.start();
  p.respond(response({ profileId: 'me', replyId: 'b' }, 'And this'));
  p.respond(response({ profileId: 'me', replyId: 'c' }, undefined, 'default'));
  p.respond(response({ profileId: 'someone-else', replyId: 'd' }, 'Not mine'));
  await settle();
  assert.deepEqual(p.sent.map(({ clientNonce, content }) => [clientNonce, content]), [['notification:a', 'Better'], ['notification:b', 'And this']]);
  const [, actions] = p.categories()[0] as [string, { options: object }[]];
  assert.deepEqual(actions[0]?.options, { opensAppToForeground: true });
});

test('the app, the native module and the server agree on the names they share', () => {
  const app = readFileSync('lib/notification-replies.ts', 'utf8');
  const server = readFileSync('convex/notificationReplies.ts', 'utf8');
  const swift = readFileSync('modules/reed-reply/ios/NotificationReply.swift', 'utf8') + readFileSync('modules/reed-reply/ios/ReedReplyAppDelegate.swift', 'utf8');
  const nonce = /REPLY_NONCE = '(.+)'/.exec(readFileSync('convex/notificationAnswers.ts', 'utf8'))?.[1];
  assert.ok(app.includes(`clientNonce: \`${nonce}`));
  assert.ok(app.includes("'reed_message'") && server.includes("'reed_message'"));
  assert.ok(app.includes("REPLY_ACTION = 'reply'") && swift.includes('actionIdentifier == "reply"'));
  for (const name of ['profileId', 'replyId', 'replyKey', 'replyUrl']) assert.ok(server.includes(`${name}:`) && swift.includes(`data["${name}"]`), name);
});
