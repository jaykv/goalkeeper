import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';

const EvalsSettings = lazyPart(() => import('./Pages.tsx'), 'EvalsSettings');

export default defineWebIntegration({ settings: [{ id: 'evals', label: 'Evals', group: 'Agents', order: 2.5, Component: EvalsSettings }] });
