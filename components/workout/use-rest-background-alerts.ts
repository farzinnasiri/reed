import { useEffect, useMemo, useRef } from 'react';
import { getRestDeadline } from '@/domains/workout/rest';
import { restCompleteAlert, silentRestCompleteAlert } from '@/lib/rest-alert-definition';
import { useSoundPreference } from '@/design/sound-feedback';
import { useScheduledAlert } from '@/lib/use-scheduled-alert';
import type { RestCard } from './workout-surface.types';

type UseRestBackgroundAlertsParams = {
  cardMode: 'capture' | 'live_cardio' | 'rest';
  onPermissionDenied: () => void;
  onPermissionGranted?: () => void;
  restCard: RestCard | null;
};

export function useRestBackgroundAlerts({
  cardMode,
  onPermissionDenied,
  onPermissionGranted,
  restCard,
}: UseRestBackgroundAlertsParams) {
  const soundPreference = useSoundPreference();
  const loggedAlertKeyRef = useRef<string | null>(null);
  const isRestRunning = cardMode === 'rest' && Boolean(restCard?.isRunning);
  const fireAt = restCard ? getRestDeadline(restCard) : null;
  const alertKey = isRestRunning && restCard && fireAt !== null
    ? `${restCard.sessionExerciseId}:${restCard.nextSetNumber}:${fireAt}`
    : null;
  const exerciseName = restCard?.exerciseName;
  const nextSetNumber = restCard?.nextSetNumber;
  const payload = useMemo(
    () =>
      exerciseName !== undefined && nextSetNumber !== undefined
        ? {
            exerciseName,
            nextSetNumber,
          }
        : null,
    [exerciseName, nextSetNumber],
  );

  useScheduledAlert({
    alertKey,
    definition: soundPreference.enabled ? restCompleteAlert : silentRestCompleteAlert,
    enabled: isRestRunning && soundPreference.ready,
    fireAt,
    onPermissionDenied,
    onPermissionGranted,
    payload,
  });

  useEffect(() => {
    if (!alertKey) {
      loggedAlertKeyRef.current = null;
      return;
    }

    if (!restCard || loggedAlertKeyRef.current === alertKey) {
      return;
    }

    loggedAlertKeyRef.current = alertKey;
    console.info('[rest-timer-alerts]', 'schedule-requested', {
      durationSeconds: restCard.durationSeconds,
      fireAt,
      nextSetNumber: restCard.nextSetNumber,

    });
  }, [alertKey, fireAt, restCard]);

}
