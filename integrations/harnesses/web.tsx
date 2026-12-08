import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';

const YourAgents = lazyPart(() => import('./Pages.tsx'), 'YourAgents');

export default defineWebIntegration({ settings: [{ id: 'your-agents', label: 'Your agents', group: 'Agents', order: 1.3, Component: YourAgents }] });
