import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';

const Fallbacks = lazyPart(() => import('./Pages.tsx'), 'Fallbacks');

export default defineWebIntegration({ settings: [{ id: 'fallbacks', label: 'Fallbacks', group: 'Agents', order: 1.6, Component: Fallbacks }] });
