import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';

const Triggers = lazyPart(() => import('./Pages.tsx'), 'Triggers');

export default defineWebIntegration({ settings: [{ id: 'issue-triggers', label: 'Issue triggers', group: 'Code', order: 4, Component: Triggers }] });
