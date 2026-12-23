const PUBLIC_COLLECTIVE_SECONDS = 3;

export const collectiveWaitingText = "等待响应";

/** The public clock shows the first three seconds of either collective window. */
export function publicCollectiveCountdown(endsAt: number, totalMs: number, now: number): number | null {
  if (endsAt <= 0) return null;
  const visibleEnd = endsAt - Math.max(0, totalMs - PUBLIC_COLLECTIVE_SECONDS * 1_000);
  return Math.max(0, Math.min(PUBLIC_COLLECTIVE_SECONDS, Math.ceil((visibleEnd - now) / 1_000)));
}

export function collectiveCountdownText(seconds: number): string {
  return seconds > 0 ? `${seconds}秒` : collectiveWaitingText;
}
