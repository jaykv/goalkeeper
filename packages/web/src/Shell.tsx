/** The frame: icon rail, list column, main area. Everything inside comes from integrations. */
import { SlotsContext, Unauthorized, useApi, type WebIntegration } from '@goalkeeper/sdk/web';
import { arrange, useLayout } from '@goalkeeper/sdk/layout';
import { Tooltip, TooltipContent, TooltipTrigger } from '@mastra/playground-ui/components/Tooltip';
import { PanelLeft } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { NavLink, Route, Routes, useLocation, useNavigate } from 'react-router';
import { SignIn } from './SignIn.tsx';
import { collect } from './slots.ts';

const modules = import.meta.glob<{ default: WebIntegration }>('../../../integrations/*/web.tsx', { eager: true });
const byId = Object.fromEntries(Object.entries(modules).map(([path, m]) => [path.split('/').at(-2)!, m.default]));

interface IntegrationInfo {
  id: string;
  active: boolean;
}

export function Shell() {
  const info = useApi<IntegrationInfo[]>('/integrations', { interval: 5000 });
  // Open beside the page on a wide screen; over it, and closed to begin with, on a narrow one.
  const narrow = () => matchMedia('(max-width: 767px)').matches;
  const [open, setOpen] = useState(() => !narrow());
  const { pathname } = useLocation();
  useEffect(() => {
    if (narrow()) setOpen(false);
  }, [pathname]);
  // Follow the window across the narrow line: beside the page when wide, out of the way when not.
  useEffect(() => {
    const query = matchMedia('(max-width: 767px)');
    const changed = () => setOpen(!query.matches);
    query.addEventListener('change', changed);
    return () => query.removeEventListener('change', changed);
  }, []);
  const active = (info.data ?? []).filter(p => p.active).map(p => p.id);
  const key = active.join(',');
  const collected = useMemo(() => collect(key ? key.split(',') : [], byId), [key]);
  const layout = useLayout();
  const slots = useMemo(
    () => ({
      ...collected,
      // The way back to these choices can never be hidden.
      rail: arrange(collected.rail, 'rail', layout, ['themes', 'settings', 'universes']),
      panel: arrange(collected.panel, 'panel', layout),
      sessionTabs: arrange(collected.sessionTabs, 'tabs', layout),
      settings: arrange(collected.settings, 'settings', layout),
    }),
    [collected, layout],
  );
  const navigate = useNavigate();
  // Only on arrival at the front door, once the choice is known.
  const [arrived, setArrived] = useState(() => location.pathname !== '/');
  useEffect(() => {
    if (arrived || layout.start === '/') return;
    setArrived(true);
    navigate(layout.start, { replace: true });
  }, [layout.start]);

  if (info.error instanceof Unauthorized) return <SignIn />;
  if (info.error) return <p className="p-8 text-sm text-muted-foreground">{info.error.message}</p>;
  if (!info.data) return null;

  const flat = layout.rail === 'top' || layout.rail === 'bottom';
  // The tooltip opens away from the edge the rail sits on.
  const side = ({ left: 'right', right: 'left', top: 'bottom', bottom: 'top' } as const)[layout.rail];
  const icon = (item: (typeof slots.rail)[number]) => (
    <Tooltip key={item.id}>
      <TooltipTrigger
        render={props => (
          <NavLink
            {...props}
            to={item.to}
            // Where one rail address sits under another, only the nearer one lights up.
            end={item.to === '/' || slots.rail.some(other => other.to !== item.to && other.to.startsWith(`${item.to}/`) && pathname.startsWith(other.to))}
            aria-label={item.label}
            className={({ isActive }) =>
              `relative grid size-8 shrink-0 place-items-center rounded-lg transition-colors ${isActive ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:bg-card hover:text-foreground'}`
            }
          >
            <item.icon size={17} />
            {item.badge && <item.badge />}
          </NavLink>
        )}
      />
      <TooltipContent side={side}>{item.label}</TooltipContent>
    </Tooltip>
  );

  return (
    <SlotsContext.Provider value={slots}>
      {/* For keyboards and screen readers: past the rail and the list, straight to the page. */}
      <a
        href="#main"
        onClick={e => (e.preventDefault(), document.getElementById('main')?.focus())}
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-foreground focus:px-3 focus:py-2 focus:text-sm focus:text-background"
      >
        Skip to the page
      </a>
      <div className={`flex h-full gap-1 p-1.5 ${flat ? 'flex-col' : ''}`}>
        <nav
          className={`flex shrink-0 items-center gap-1 ${flat ? 'h-10 flex-row overflow-x-auto px-1' : 'w-10 flex-col py-1'} ${layout.rail === 'right' || layout.rail === 'bottom' ? 'order-last' : ''}`}
        >
          {slots.rail.filter(i => i.placement !== 'bottom').map(icon)}
          <div className="flex-1" />
          {slots.rail.filter(i => i.placement === 'bottom').map(icon)}
          {layout.panel !== 'hidden' && (
            <button
              className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-card"
              onClick={() => setOpen(!open)}
              aria-label="Toggle the list"
            >
              <PanelLeft size={17} />
            </button>
          )}
        </nav>
        <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl border border-border bg-background">
          {open && layout.panel !== 'hidden' && (
            <aside
              className={`absolute inset-y-0 z-20 flex shrink-0 flex-col overflow-y-auto border-border bg-background p-2 md:static ${layout.panel === 'right' ? 'right-0 order-last border-l' : 'left-0 border-r'}`}
              style={{ width: layout.panelWidth }}
            >
              {slots.panel.map(({ id, Component }) => (
                <Component key={id} />
              ))}
            </aside>
          )}
          <main id="main" tabIndex={-1} className="flex min-w-0 flex-1 flex-col overflow-hidden outline-none">
            <Routes>
              {slots.routes.map(route => (
                <Route key={route.path} path={route.path} element={route.element} />
              ))}
              <Route path="*" element={<NotFound />} />
            </Routes>
          </main>
        </div>
      </div>
      {slots.overlays.map(({ id, Component }) => (
        <Component key={id} />
      ))}
    </SlotsContext.Provider>
  );
}

/** An address nothing draws: when it is a turned-off integration's page, say which and how to turn it on. */
function NotFound() {
  const { pathname } = useLocation();
  const integrations = useApi<{ id: string; name: string; enabled: boolean }[]>('/integrations', { interval: false });
  const first = pathname.split('/')[1] ?? '';
  const off = integrations.data?.find(i => !i.enabled && (i.id === first || i.id === first.replace(/s$/, '')));
  return (
    <div className="space-y-3 p-8 text-sm">
      {off ? (
        <>
          <p className="font-medium">{off.name} is turned off</p>
          <p className="text-muted-foreground">This page belongs to it. Turn it on to use it; nothing else changes.</p>
        </>
      ) : (
        <p className="text-muted-foreground">Nothing here. The address may be wrong, or the integration that draws it may be off.</p>
      )}
      <p className="flex gap-4">
        <NavLink className="underline underline-offset-2" to={off ? `/settings/integrations?q=${encodeURIComponent(off.name)}` : '/settings/integrations'}>
          {off ? `Turn on ${off.name}` : 'See integrations'}
        </NavLink>
        <NavLink className="underline underline-offset-2" to="/needs-you">
          Go to Needs you
        </NavLink>
      </p>
    </div>
  );
}
