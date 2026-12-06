import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';
import { Fingerprint } from 'lucide-react';

const TastePage = lazyPart(() => import('./Pages.tsx'), 'TastePage');

export default defineWebIntegration({
  rail: [{ id: 'taste', label: 'Your taste', icon: Fingerprint, to: '/taste', order: 3.2 }],
  routes: [{ path: '/taste', element: <TastePage /> }],
});
