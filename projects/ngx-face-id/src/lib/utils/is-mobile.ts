/**
 * Same check BAM used in production: user agent OR narrow screen.
 * The liveness thresholds (miss count, turn distance) depend on it, so it must not drift.
 */
export function isMobile(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }

  const userAgentCheck =
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(
      navigator.userAgent,
    );

  const screenCheck = window.matchMedia('(max-width: 768px)').matches;

  return userAgentCheck || screenCheck;
}
