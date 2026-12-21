import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';

const RemoteAgents = lazyPart(() => import('./Pages.tsx'), 'RemoteAgents');

export default defineWebIntegration({ settings: [{ id: 'ag-ui-agents', label: 'AG-UI agents', group: 'Agents', order: 1.5, Component: RemoteAgents }] });
