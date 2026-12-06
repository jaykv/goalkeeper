import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';
import { Link2 } from 'lucide-react';

const Provenance = lazyPart(() => import('./Pages.tsx'), 'Provenance');
const SessionProvenance = lazyPart(() => import('./Pages.tsx'), 'SessionProvenance');

export default defineWebIntegration({
  rail: [{ id: 'provenance', label: 'Provenance', icon: Link2, to: '/provenance', order: 8 }],
  routes: [{ path: '/provenance', element: <Provenance /> }],
  sessionTabs: [{ id: 'provenance', label: 'Provenance', order: 9, Component: SessionProvenance }],
});
