import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';
import { Landmark } from 'lucide-react';

const Principles = lazyPart(() => import('./Pages.tsx'), 'Principles');

export default defineWebIntegration({
  rail: [{ id: 'principles', label: 'Principles', icon: Landmark, to: '/principles', order: 3.1 }],
  routes: [{ path: '/principles', element: <Principles /> }],
});
