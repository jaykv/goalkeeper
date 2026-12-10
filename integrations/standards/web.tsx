import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';

const StandardsPage = lazyPart(() => import('./Pages.tsx'), 'StandardsPage');

export default defineWebIntegration({
  routes: [{ path: '/standards', element: <StandardsPage /> }],
  commands: [{ id: 'standards.interview', label: 'Set up team standards', group: 'Go to', keywords: ['agents.md', 'conventions', 'locked', 'default'], to: '/standards' }],
});
