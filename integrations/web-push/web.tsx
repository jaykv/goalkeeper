import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';

const Notifications = lazyPart(() => import('./Pages.tsx'), 'Notifications');

export default defineWebIntegration({ settings: [{ id: 'notifications', label: 'Notifications', group: 'You', order: 1.8, Component: Notifications }] });
