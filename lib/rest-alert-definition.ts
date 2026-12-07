import type { ScheduledAlertDefinition } from '@/lib/background-alerts';

export type RestCompleteAlertPayload = {
  exerciseName: string;
  nextSetNumber: number;
};

export const restCompleteAlert: ScheduledAlertDefinition<RestCompleteAlertPayload> = {
  // v5: the sound changed to the gentle alarm, and Android keeps a channel's first sound forever.
  androidChannelId: 'rest-timer-alerts-v5',
  androidChannelName: 'Rest timer alerts',
  foregroundManaged: true,
  // Time Sensitive: a Workout Focus still lets the end of rest through. The silent switch still applies.
  iosInterruptionLevel: 'timeSensitive',
  sound: 'rest_alarm.wav',
  vibrationPattern: [0, 80, 100, 80],
  buildContent: ({ exerciseName, nextSetNumber }) => ({
    body: `${exerciseName} · Set ${nextSetNumber} is ready.`,
    title: 'Rest complete',
  }),
};

export const silentRestCompleteAlert: ScheduledAlertDefinition<RestCompleteAlertPayload> = {
  ...restCompleteAlert,
  androidChannelId: 'rest-timer-alerts-silent-v5',
  androidChannelName: 'Rest timer alerts (silent)',
  sound: null,
};
