import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';
import { FileText } from 'lucide-react';

const Artifacts = lazyPart(() => import('./Pages.tsx'), 'Artifacts');
const SessionArtifacts = lazyPart(() => import('./Pages.tsx'), 'SessionArtifacts');

export default defineWebIntegration({
  rail: [{ id: 'artifacts', label: 'Artifacts', icon: FileText, to: '/artifacts', order: 4.5 }],
  routes: [
    { path: '/artifacts', element: <Artifacts /> },
    { path: '/artifacts/:id', element: <Artifacts /> },
  ],
  sessionTabs: [{ id: 'artifacts', label: 'Artifacts', order: 5, Component: SessionArtifacts }],
});
