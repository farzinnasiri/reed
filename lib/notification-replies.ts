import * as Notifications from 'expo-notifications';
import { AppState, Platform } from 'react-native';
import type { Id } from '@/convex/_generated/dataModel';
import ReedReply, { type UnsentReply } from '@/modules/reed-reply';

// Replying to Reed from a notification. On iOS the reply is sent without opening the app
// (modules/reed-reply); this registers the button and sends anything that could not go then.
// Android opens the app to send it. The server knows each reply by its notification, so one that
// arrives twice is one message (convex/notificationReplies.ts).

/** The server names it in each push (convex/notificationReplies.ts). */
const REED_MESSAGE_CATEGORY = 'reed_message';
/** modules/reed-reply/ios looks for it. */
const REPLY_ACTION = 'reply';

type SendMessage = (message: { clientNonce: string; clientNow: number; clientTimeZone: string; content: string; source: 'typed' }) => Promise<unknown>;

/** True when the response is a reply that something here, or the native module, sends. */
export function isNotificationReply(response: Notifications.NotificationResponse) {
  return response.actionIdentifier === REPLY_ACTION;
}

/** Starts taking this person's replies; returns how to stop. */
export function startNotificationReplies({ profileId, sendMessage }: { profileId: Id<'profiles'>; sendMessage: SendMessage }) {
  // A build from before the native module gets no button: it could not send.
  if (Platform.OS === 'ios' && !ReedReply) return () => {};

  void Notifications.setNotificationCategoryAsync(REED_MESSAGE_CATEGORY, [{
    buttonTitle: 'Reply',
    identifier: REPLY_ACTION,
    options: { opensAppToForeground: Platform.OS === 'android' },
    textInput: { placeholder: 'Message Reed', submitButtonTitle: 'Send' },
  }]).catch(error => console.warn('[notification-replies] no Reply button', error));

  const send = (reply: UnsentReply) => sendMessage({
    clientNonce: `notification:${reply.id}`,
    clientNow: Date.now(),
    clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    content: reply.text,
    source: 'typed',
  });
  const failed = (error: unknown) => console.warn('[notification-replies] reply not sent', error);

  if (Platform.OS === 'ios') {
    const sendWaiting = () => {
      // One left by someone else who was signed in here waits for them.
      for (const reply of ReedReply?.unsent().filter(waiting => waiting.profileId === profileId) ?? []) {
        send(reply).then(() => {
          ReedReply?.sent(reply.id);
          // The notification that said it was waiting.
          return Notifications.dismissNotificationAsync(`reply-${reply.id}`);
        }).catch(failed);
      }
    };
    sendWaiting();
    const foreground = AppState.addEventListener('change', state => {
      if (state === 'active') sendWaiting();
    });
    return () => foreground.remove();
  }

  const take = (response: Notifications.NotificationResponse | null) => {
    if (!response || !isNotificationReply(response)) return;
    const { data } = response.notification.request.content;
    const text = response.userText?.trim();
    Notifications.clearLastNotificationResponse();
    void Notifications.dismissNotificationAsync(response.notification.request.identifier);
    if (!text || typeof data?.replyId !== 'string' || data.profileId !== profileId) return;
    send({ id: data.replyId, profileId, text }).catch(failed);
  };
  // The reply may be what opened the app.
  take(Notifications.getLastNotificationResponse());
  const responses = Notifications.addNotificationResponseReceivedListener(take);
  return () => responses.remove();
}
