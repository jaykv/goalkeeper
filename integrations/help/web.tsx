import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';
import { CircleHelp } from 'lucide-react';

const Help = lazyPart(() => import('./Pages.tsx'), 'Help');

export default defineWebIntegration({
  rail: [{ id: 'help', label: 'Help', icon: CircleHelp, to: '/help', order: 0, placement: 'bottom' }],
  routes: [{ path: '/help', element: <Help /> }],
});
