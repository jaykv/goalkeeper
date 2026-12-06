import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';
import { SearchIcon } from 'lucide-react';

const Search = lazyPart(() => import('./Pages.tsx'), 'Search');

export default defineWebIntegration({
  rail: [{ id: 'search', label: 'Search', icon: SearchIcon, to: '/search', order: 4 }],
  routes: [{ path: '/search', element: <Search /> }],
});
