import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';

const Secrets = lazyPart(() => import('./Pages.tsx'), 'Secrets');

export default defineWebIntegration({ settings: [{ id: 'secrets', label: 'Secrets', group: 'Agents', order: 3, Component: Secrets }] });
