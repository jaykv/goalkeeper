import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';

const Models = lazyPart(() => import('./Pages.tsx'), 'Models');

export default defineWebIntegration({ settings: [{ id: 'models', label: 'Models', group: 'Agents', order: 1.5, Component: Models }] });
