import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';

const SkillFolders = lazyPart(() => import('./Pages.tsx'), 'SkillFolders');

export default defineWebIntegration({ settings: [{ id: 'skill-folders', label: 'Skills', group: 'Agents', order: 1.6, Component: SkillFolders }] });
