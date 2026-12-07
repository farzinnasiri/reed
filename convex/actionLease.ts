/** Convex kills a Node action at 10 minutes. A claim older than this no longer has a worker. */
export const ACTION_CLAIM_LEASE_MS = 11 * 60 * 1000;

export function actionClaimIsLive(claimedAt: number | undefined, now: number) {
  return claimedAt !== undefined && now - claimedAt < ACTION_CLAIM_LEASE_MS;
}
