import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';

const GatesSettings = lazyPart(() => import('./Pages.tsx'), 'GatesSettings');

export default defineWebIntegration({ settings: [{ id: 'gates', label: 'Gates', group: 'Code', order: 1.5, Component: GatesSettings }] });
