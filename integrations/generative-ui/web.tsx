import type { Spec } from '@json-render/core';
import { Card, Empty, Page, Problem } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi, useSend } from '@goalkeeper/sdk/web';
import { LayoutTemplate } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef } from 'react';
import { NavLink, useParams } from 'react-router';
import { useLive, type Feed } from '../sessions/ui.tsx';
import { applied, operationsIn, type Surface } from './a2ui.ts';
import type { Kept, Panel } from './server.ts';

const LoadedDrawing = lazy(() => import('./Drawn.tsx'));
/** Drawn once its code has arrived; until then the space stays quiet. */
export const Drawn = (props: { spec: Spec; send?: (text: string) => void; botId?: string }) => (
  <Suspense fallback={<div className="h-8 animate-pulse rounded-lg bg-muted/50" aria-hidden />}>
    <LoadedDrawing {...props} />
  </Suspense>
);

const LoadedSurface = lazy(() => import('./A2ui.tsx'));

/** A spec drawn on its own, outside a chat: Keeper pins these onto pages. Reply buttons answer `sessionId`. */
export function Drawing({ spec, sessionId }: { spec: Spec; sessionId: string }) {
  const send = useSend<string>(text => [`/sessions/${sessionId}/messages`, 'POST', { text }]);
  return <Drawn spec={spec} send={text => send.mutate(text)} />;
}


interface ScreenInfo {
  integration: string;
  from: string;
  id: string;
  label: string;
}

/** Listed beside the rail, only once some integration has a screen. */
function ScreenList() {
  const screens = useApi<ScreenInfo[]>('/screens', { interval: 5000 });
  if (!screens.data?.length) return null;
  return (
    <section className="mt-3" aria-label="Screens">
      <h2 className="px-2 text-sm font-medium">Screens</h2>
      {screens.data.map(screen => (
        <NavLink
          key={`${screen.integration}/${screen.id}`}
          to={`/screens/${screen.integration}/${screen.id}`}
          title={`From ${screen.from}`}
          className={({ isActive }) => `flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm ${isActive ? 'bg-muted' : 'hover:bg-card'}`}
        >
          <LayoutTemplate size={14} className="shrink-0 text-muted-foreground" />
          <span className="truncate">{screen.label}</span>
        </NavLink>
      ))}
    </section>
  );
}

function Screen() {
  const { integration, screen } = useParams();
  const drawn = useApi<ScreenInfo & { spec: Spec }>(`/screens/${integration}/${screen}`, { interval: 5000 });
  return (
    <Page title={drawn.data?.label ?? 'Screen'} actions={drawn.data && <span className="text-xs text-muted-foreground">From {drawn.data.from}</span>}>
      <div className="flex-1 overflow-y-auto p-4">
        <Problem error={drawn.error} />
        {drawn.data ? <Drawn spec={drawn.data.spec} /> : !drawn.error && <Empty>Loading…</Empty>}
      </div>
    </Page>
  );
}

function Panels({ sessionId }: { sessionId: string }) {
  const panels = useApi<Panel[]>(`/sessions/${sessionId}/panels`, { interval: 700 });
  const send = useSend<string>(text => [`/sessions/${sessionId}/messages`, 'POST', { text }]);
  return (
    <>
      {panels.data?.map(panel => (
        <Card key={panel.id} className="space-y-2">
          <Drawn spec={panel.spec} send={text => send.mutate(text)} />
        </Card>
      ))}
    </>
  );
}

/** What the stream last said about each surface, over what was read before it. */
function Surfaces({ sessionId }: { sessionId: string }) {
  const kept = useApi<Kept[]>(`/sessions/${sessionId}/surfaces`, { interval: 1500 });
  const live = useLive(sessionId);
  // When the stream ends, what it last drew stands until the page has read again.
  const last = useRef<{ drawn: Feed['drawn']; at: number }>({ drawn: {}, at: 0 });
  const drawn = live?.drawn ?? (last.current.at > kept.dataUpdatedAt ? last.current.drawn : {});
  useEffect(() => {
    if (live) last.current = { drawn: live.drawn, at: Date.now() };
  }, [live]);
  const surfaces = new Map<string, Surface>(kept.data?.map(s => [s.id, s]));
  const building = new Set<string>();
  for (const { type, content } of Object.values(drawn)) {
    if (type !== 'a2ui-surface') continue;
    const { surfaces: now, gone, unfinished } = applied([], operationsIn(content), true);
    for (const s of now) surfaces.set(s.id, s);
    for (const id of gone) surfaces.delete(id);
    if (unfinished) for (const s of now) building.add(s.id);
  }
  return [...surfaces.values()].map(s => (
    <Card key={s.id} className="space-y-3">
      <Suspense fallback={<div className="h-8 animate-pulse rounded-lg bg-muted/50" aria-hidden />}>
        <LoadedSurface sessionId={sessionId} surface={s} building={building.has(s.id)} />
      </Suspense>
    </Card>
  ));
}

export default defineWebIntegration({
  chatBlocks: [
    { id: 'generative-ui', Component: Panels },
    { id: 'surfaces', Component: Surfaces },
  ],
  panel: [{ id: 'screens', order: 30, Component: ScreenList }],
  routes: [{ path: '/screens/:integration/:screen', element: <Screen />, list: true }],
});
