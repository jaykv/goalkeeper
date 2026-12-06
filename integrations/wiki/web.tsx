import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';
import { BookOpen } from 'lucide-react';

const WikiPage = lazyPart(() => import('./Pages.tsx'), 'WikiPage');

export default defineWebIntegration({
  rail: [{ id: 'wiki', label: 'Wiki', icon: BookOpen, to: '/wiki', order: 5 }],
  routes: [{ path: '/wiki', element: <WikiPage /> }],
});
