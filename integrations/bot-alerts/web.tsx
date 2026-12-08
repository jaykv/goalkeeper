import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';

const AlertsSettings = lazyPart(() => import('./Pages.tsx'), 'AlertsSettings');

export default defineWebIntegration({ settings: [{ id: 'bot-alerts', label: 'Alerts', group: 'Agents', order: 2.6, Component: AlertsSettings }] });
