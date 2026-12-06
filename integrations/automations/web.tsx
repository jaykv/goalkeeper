import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';
import { Clock } from 'lucide-react';

const Automations = lazyPart(() => import('./Pages.tsx'), 'Automations');

export default defineWebIntegration({
  rail: [{ id: 'automations', label: 'Automations', icon: Clock, to: '/automations', order: 6 }],
  routes: [{ path: '/automations', element: <Automations /> }],
});
