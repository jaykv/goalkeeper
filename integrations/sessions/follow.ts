import type { AGUIEvent } from '@ag-ui/core';
import type { Session, SessionEvent } from '@goalkeeper/sdk';
import { follow, useApi } from '@goalkeeper/sdk/web';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { LiveItem, Queued } from './api.ts';
import { emptyFeed, read, type Feed } from './feed.ts';

export type SessionDetail = Session & { events: SessionEvent[]; partial: string; live?: LiveItem[]; queued?: Queued[] };

const liveKey = (sessionId: string) => ['live', sessionId];

/** What the open chat's stream says right now, for a panel beside it; nothing while it does not stream. */
export const useLive = (sessionId: string) => useQuery<Feed | null>({ queryKey: liveKey(sessionId), queryFn: () => null, enabled: false }).data ?? undefined;

/** Whether this tab is being looked at. A browser keeps only six connections open to a server, all tabs together. */
function useLooking() {
  const [looking, setLooking] = useState(() => !document.hidden);
  useEffect(() => {
    const changed = () => setLooking(!document.hidden);
    document.addEventListener('visibilitychange', changed);
    return () => document.removeEventListener('visibilitychange', changed);
  }, []);
  return looking;
}

/**
 * A session, live. While it works and you are looking, its events stream in; otherwise, or where the
 * stream cannot get through, it is read again every so often.
 */
export function useSession(sessionId: string) {
  const path = `/sessions/${sessionId}`;
  const client = useQueryClient();
  const [feed, setFeed] = useState<Feed>();
  const [tries, setTries] = useState(0);
  const looking = useLooking();
  const detail = useApi<SessionDetail>(path, { interval: feed ? 5000 : 700 });
  const loaded = !!detail.data;
  const working = detail.data?.status === 'working';

  useEffect(() => {
    if (!loaded || !working || !looking) return;
    const abort = new AbortController();
    let now = emptyFeed(client.getQueryData<SessionDetail>([path])?.events ?? []);
    let drawing = 0;
    // Many events can land between two frames; they are drawn as one.
    const draw = () => {
      drawing = 0;
      setFeed(now);
      client.setQueryData(liveKey(sessionId), now);
    };
    const reread = () => client.invalidateQueries({ queryKey: [path] });
    const seen = (event: unknown) => {
      const before = now.session.status;
      now = read(now, event as AGUIEvent);
      if (now.lost) return abort.abort();
      if (before === 'working' && now.session.status !== 'working') void reread();
      drawing ||= requestAnimationFrame(draw);
    };
    let again: ReturnType<typeof setTimeout> | undefined;
    follow(`${path}/stream?from=${now.events.length}`, seen, abort.signal)
      .catch(() => {})
      .finally(() => {
        if (abort.signal.aborted && !now.lost) return;
        setFeed(undefined);
        void reread();
        again = setTimeout(() => setTries(n => n + 1), 1000);
      });
    return () => {
      abort.abort();
      clearTimeout(again);
      cancelAnimationFrame(drawing);
      setFeed(undefined);
      client.setQueryData(liveKey(sessionId), null);
    };
  }, [path, sessionId, loaded, working, looking, tries, client]);

  // Whichever knows more: the stream while it runs, and the page's own reading once that has moved on.
  const ahead = detail.data && feed && feed.events.length >= detail.data.events.length;
  const data: (SessionDetail & { live: LiveItem[]; paused: boolean }) | undefined = detail.data && {
    ...detail.data,
    live: detail.data.live ?? [],
    paused: !!feed?.paused.length,
    ...(ahead && { ...feed.session, events: feed.events, live: feed.live, ...(feed.queued && { queued: feed.queued }) }),
  };
  return { data, error: detail.error };
}
