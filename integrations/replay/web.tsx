import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';

const ReplaySettings = lazyPart(() => import('./Pages.tsx'), 'ReplaySettings');

export default defineWebIntegration({ settings: [{ id: 'replays', label: 'Replays', group: 'Agents', order: 2.55, Component: ReplaySettings }] });
