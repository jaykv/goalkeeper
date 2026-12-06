import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';
import { BookMarked } from 'lucide-react';

const KnowledgePage = lazyPart(() => import('./Pages.tsx'), 'KnowledgePage');

export default defineWebIntegration({
  rail: [{ id: 'knowledge', label: 'Knowledge', icon: BookMarked, to: '/knowledge', order: 4.8 }],
  routes: [{ path: '/knowledge', element: <KnowledgePage /> }],
});
