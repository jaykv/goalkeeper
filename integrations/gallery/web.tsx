/**
 * The starter gallery: ready-made Bots and workflows to start from. Picking one opens it in the share
 * preview, the same place a pasted code goes, so it is seen whole and placed before anything is added.
 */
import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';

const Gallery = lazyPart(() => import('./Pages.tsx'), 'Gallery');

export default defineWebIntegration({
  routes: [{ path: '/gallery', element: <Gallery /> }],
  commands: [{ id: 'gallery.open', label: 'Browse starter Bots and workflows', group: 'Share', keywords: ['gallery', 'starter', 'templates', 'examples', 'ideas'], to: '/gallery' }],
});
