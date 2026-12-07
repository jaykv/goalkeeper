/** When the person was last here, kept in this browser: what "while you were away" counts from. */
import { useEffect, useState } from 'react';

export const SEEN = 'goalkeeper.lastSeen';
/** When this visit began, as the last visit's end: written once per load by `SeenKeeper`. */
export const AWAY_SINCE = 'goalkeeper.awaySince';
export const HOUR = 3_600_000;

/** Mounted everywhere: notes when the person was last here, so the next visit knows what is new. */
export function SeenKeeper() {
  useEffect(() => {
    if (sessionStorage.getItem(AWAY_SINCE) === null) sessionStorage.setItem(AWAY_SINCE, localStorage.getItem(SEEN) ?? '');
    const mark = () => document.visibilityState === 'visible' && localStorage.setItem(SEEN, String(Date.now()));
    const leave = () => localStorage.setItem(SEEN, String(Date.now()));
    mark();
    const timer = setInterval(mark, 60_000);
    document.addEventListener('visibilitychange', leave);
    window.addEventListener('pagehide', leave);
    return () => (clearInterval(timer), document.removeEventListener('visibilitychange', leave), window.removeEventListener('pagehide', leave));
  }, []);
  return null;
}

/** The start of "while you were away": the last visit, or the last 12 hours when that was moments ago. */
export function useAwaySince(): { since: number; fallback: boolean } {
  const [since] = useState(() => {
    const last = Number(sessionStorage.getItem(AWAY_SINCE) || localStorage.getItem(SEEN) || 0);
    const now = Date.now();
    if (!last || now - last < HOUR) return { since: now - 12 * HOUR, fallback: true };
    return { since: Math.max(last, now - 7 * 24 * HOUR), fallback: false };
  });
  return since;
}

