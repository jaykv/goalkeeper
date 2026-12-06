import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';
import { MessagesSquare } from 'lucide-react';

const BoardPage = lazyPart(() => import('./Pages.tsx'), 'BoardPage');

export default defineWebIntegration({
  rail: [{ id: 'board', label: 'Board', icon: MessagesSquare, to: '/board', order: 3.5 }],
  routes: [
    { path: '/board', element: <BoardPage /> },
    { path: '/board/:channel', element: <BoardPage /> },
  ],
});
