import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';
import { Blocks, SettingsIcon } from 'lucide-react';

const Integrations = lazyPart(() => import('./Pages.tsx'), 'Integrations');
const Settings = lazyPart(() => import('./Pages.tsx'), 'Settings');

export default defineWebIntegration({
  rail: [
    { id: 'integrations', label: 'Integrations', icon: Blocks, to: '/settings/integrations', order: 1, placement: 'bottom' },
    { id: 'settings', label: 'Settings', icon: SettingsIcon, to: '/settings', order: 2, placement: 'bottom' },
  ],
  routes: [
    { path: '/settings', element: <Settings /> },
    { path: '/settings/:section', element: <Settings /> },
  ],
  settings: [{ id: 'integrations', label: 'Integrations', group: 'This app', order: 9, Component: Integrations }],
});
