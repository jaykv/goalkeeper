import { defineWebIntegration } from '@goalkeeper/sdk/web';
import { Tests } from './ui.tsx';

export default defineWebIntegration({ sessionTabs: [{ id: 'tests', label: 'Tests', order: 1.5, Component: Tests }] });
