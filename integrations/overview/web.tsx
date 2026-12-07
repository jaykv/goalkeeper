/**
 * Overview: the dashboard. Its page and charts load when it is first opened, so they cost nothing on
 * other pages; only the small visit-keeper runs everywhere.
 */
import { defineWebIntegration } from '@goalkeeper/sdk/web';
import { LayoutDashboard } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { SeenKeeper } from './Seen.tsx';

const Page = lazy(() => import('./Page.tsx'));

export default defineWebIntegration({
  rail: [{ id: 'overview', label: 'Overview', icon: LayoutDashboard, to: '/overview', order: 1.5 }],
  overlays: [{ id: 'last-seen', Component: SeenKeeper }],
  routes: [
    {
      path: '/overview',
      element: (
        <Suspense fallback={null}>
          <Page />
        </Suspense>
      ),
    },
  ],
});
