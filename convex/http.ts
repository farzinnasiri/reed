import { httpRouter } from 'convex/server';
import { httpAction } from './_generated/server';
import { controlPanelCorsResponse, controlPanelHttp } from './controlPanelHttp';
import { NOTIFICATION_REPLY_PATH, notificationReplyHttp } from './notificationReplies';

const http = httpRouter();

http.route({
  handler: httpAction(async (ctx, request) => controlPanelHttp(ctx, request)),
  method: 'POST',
  path: '/control-panel',
});

http.route({
  handler: httpAction(async () => controlPanelCorsResponse()),
  method: 'OPTIONS',
  path: '/control-panel',
});

http.route({
  handler: httpAction(notificationReplyHttp),
  method: 'POST',
  path: NOTIFICATION_REPLY_PATH,
});

export default http;
