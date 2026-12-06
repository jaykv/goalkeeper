import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';
import { WorkflowIcon } from 'lucide-react';

const Builder = lazyPart(() => import('./Pages.tsx'), 'Builder');
const WorkflowPage = lazyPart(() => import('./Pages.tsx'), 'WorkflowPage');
const Workflows = lazyPart(() => import('./Pages.tsx'), 'Workflows');

export default defineWebIntegration({
  rail: [{ id: 'workflows', label: 'Workflows', icon: WorkflowIcon, to: '/workflows', order: 2.5 }],
  commands: [{ id: 'workflow.new', label: 'Build a workflow', keywords: ['new', 'automate', 'steps'], to: '/workflows/new' }],
  routes: [
    { path: '/workflows', element: <Workflows /> },
    { path: '/workflows/new', element: <Builder /> },
    { path: '/workflows/:id', element: <WorkflowPage /> },
    { path: '/workflows/:id/edit', element: <Builder /> },
  ],
});
