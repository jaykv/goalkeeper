import { Card } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi } from '@goalkeeper/sdk/web';
import { lazy, Suspense, useState } from 'react';
import type { View } from './api.ts';

const Sealed = lazy(() => import('./Sealed.tsx'));

/** The newest view of each page a session has open; earlier ones wait behind one press. */
function Views({ sessionId }: { sessionId: string }) {
  const views = useApi<View[]>(`/sessions/${sessionId}/views`, { interval: 1500 });
  const [all, setAll] = useState(false);
  const every = (views.data ?? []).toSorted((a, b) => a.at - b.at);
  const shown = all ? every : every.filter((v, i) => !every.slice(i + 1).some(o => o.server === v.server && o.uri === v.uri));
  return (
    <>
      {every.length > shown.length && (
        <button className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={() => setAll(true)}>
          Show {every.length - shown.length} earlier {every.length - shown.length === 1 ? 'view' : 'views'}
        </button>
      )}
      {shown.map(view => (
        <Card key={view.id} className="space-y-2">
          <Suspense fallback={<div className="h-24 animate-pulse rounded-lg bg-muted/50" aria-hidden />}>
            <Sealed view={view} />
          </Suspense>
        </Card>
      ))}
    </>
  );
}

export default defineWebIntegration({ chatBlocks: [{ id: 'mcp-apps', Component: Views }] });
