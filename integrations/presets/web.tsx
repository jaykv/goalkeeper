/**
 * Pick how you work, and everything that runs by itself is set up for it at once. Shown under
 * Settings, and offered by Get started as the quickest way to a first Bot and workflow.
 */
import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';

const Settings = lazyPart(() => import('./Pages.tsx'), 'Settings');

export default defineWebIntegration({
  settings: [
    { id: "presets", label: "Role presets", group: 'You', order: 0.5, Component: Settings },
  ],
});
