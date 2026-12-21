import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';

const AguiSettings = lazyPart(() => import('./Pages.tsx'), 'AguiSettings');

export default defineWebIntegration({ settings: [{ id: 'ag-ui', label: 'Apps', group: 'Agents', order: 2.7, Component: AguiSettings }] });
