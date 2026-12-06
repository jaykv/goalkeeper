/** Universes: separate setups to switch between, and the page that adds what someone shared. */
import { defineWebIntegration, lazyPart, useApi } from '@goalkeeper/sdk/web';
import type { UniverseInfo } from '@goalkeeper/sdk/server';
import { Orbit } from 'lucide-react';
import { Link } from 'react-router';

const Universes = lazyPart(() => import('./Pages.tsx'), 'Universes');
const SharePage = lazyPart(() => import('./Share.tsx'), 'SharePage');

function Current() {
  const universes = useApi<UniverseInfo[]>('/universes', { interval: 10_000 });
  const current = universes.data?.find(u => u.current);
  // Only worth the space once there is more than one to tell apart.
  if (!current || universes.data!.length < 2) return null;
  return (
    <Link to="/universes" className="mb-2 flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-medium hover:bg-card" data-testid="universe-current">
      <Orbit size={14} /> {current.name}
    </Link>
  );
}

export default defineWebIntegration({
  rail: [{ id: 'universes', label: 'Universes', icon: Orbit, to: '/universes', order: 9, placement: 'bottom' }],
  routes: [
    { path: '/universes', element: <Universes /> },
    { path: '/share', element: <SharePage /> },
  ],
  commands: [{ id: 'share.paste', label: 'Add a shared Bot or workflow', group: 'Share', keywords: ['import', 'paste', 'share', 'code', 'link'], to: '/share' }],
  panel: [{ id: 'universes', order: -1, Component: Current }],
});
