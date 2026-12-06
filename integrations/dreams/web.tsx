import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';
import { Moon } from 'lucide-react';

const DreamsPage = lazyPart(() => import('./Pages.tsx'), 'DreamsPage');

export default defineWebIntegration({
  rail: [{ id: 'dreams', label: 'Dreams', icon: Moon, to: '/dreams', order: 5.5 }],
  routes: [{ path: '/dreams', element: <DreamsPage /> }],
});
