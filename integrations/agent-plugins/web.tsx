import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';

const Plugins = lazyPart(() => import('./Pages.tsx'), 'Plugins');

export default defineWebIntegration({ settings: [{ id: 'plugins', label: 'Agent plugins', group: 'Agents', order: 4, Component: Plugins }] });
