/** Bots: each owns a goal. Their pages load when opened; the list in the side column shows everywhere. */
import { defineWebIntegration, lazyPart, useApi, useInProject } from '@goalkeeper/sdk/web';
import { Bot as BotIcon, Plus } from 'lucide-react';
import { Link, NavLink } from 'react-router';
import { Avatar, type BotView } from './Avatar.tsx';

const AllBots = lazyPart(() => import('./Pages.tsx'), 'AllBots');
const NewBot = lazyPart(() => import('./NewBot.tsx'), 'NewBot');
const EditBot = lazyPart(() => import('./NewBot.tsx'), 'EditBot');
const BotPageView = lazyPart(() => import('./BotPages.tsx'), 'BotPageView');
const BotPage = lazyPart(() => import('./Pages.tsx'), 'BotPage');
const HandOff = lazyPart(() => import('./HandOff.tsx'), 'HandOff');

function BotList() {
  const found = useApi<BotView[]>('/bots');
  const inProject = useInProject();
  const bots = { data: found.data && inProject(found.data) };
  return (
    <section className="mt-3">
      <div className="flex items-center justify-between px-2">
        <h2 className="text-sm font-medium">Bots</h2>
        <Link to="/bots/new" aria-label="New Bot" title="New Bot" className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
          <Plus size={14} />
        </Link>
      </div>
      {bots.data?.map(bot => (
        <NavLink key={bot.id} to={`/bots/${bot.id}`} className={({ isActive }) => `flex items-center gap-2 rounded-lg px-2 py-1.5 ${isActive ? 'bg-muted' : 'hover:bg-card'}`}>
          <Avatar id={bot.id} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm">{bot.name}</span>
            <span className="block text-xs text-muted-foreground">{bot.status}</span>
          </span>
          {bot.needsYou > 0 && <span className="text-xs text-muted-foreground">{bot.needsYou}</span>}
        </NavLink>
      ))}
    </section>
  );
}

export default defineWebIntegration({
  rail: [{ id: 'bots', label: 'Bots', icon: BotIcon, to: '/bots', order: 2 }],
  routes: [
    { path: '/bots', element: <AllBots /> },
    { path: '/bots/new', element: <NewBot /> },
    { path: '/bots/:id', element: <BotPage /> },
    { path: '/bots/:id/edit', element: <EditBot /> },
    { path: '/bots/:id/pages/:page', element: <BotPageView /> },
  ],
  panel: [{ id: 'bots', order: 10, Component: BotList }],
  sessionActions: [{ id: 'hand-off', Component: HandOff }],
});
