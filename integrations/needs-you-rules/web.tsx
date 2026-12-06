import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';

const Rules = lazyPart(() => import('./Pages.tsx'), 'Rules');

export default defineWebIntegration({
  settings: [
    {
      id: "needs-you-rules",
      label: "Needs you rules", group: 'You',
      order: 1.9,
      Component: Rules,
    },
  ],
});
