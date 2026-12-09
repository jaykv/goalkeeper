/** Runs: the page loads when first opened; only the rail icon and palette command cost anything elsewhere. */
import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';
import { SquareTerminal } from 'lucide-react';

const Runs = lazyPart(() => import('./Page.tsx'), 'default');

export default defineWebIntegration({
  rail: [{ id: 'agent-runs', label: 'Runs', icon: SquareTerminal, to: '/runs', order: 1.6 }],
  routes: [{ path: '/runs', element: <Runs /> }],
  commands: [{ id: 'runs.open', label: 'Runs: every agent turn, live output, diffs and cost', group: 'Go to', keywords: ['agents', 'turns', 'log', 'cost', 'diff', 'stop'], to: '/runs' }],
});
