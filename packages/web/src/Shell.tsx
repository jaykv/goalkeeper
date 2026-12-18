/** The frame: icon rail, list column, main area. Everything inside comes from integrations. */
import { SlotsContext, Unauthorized, useApi, useSlots, type WebIntegration } from '@goalkeeper/sdk/web';
import { arrange, useLayout } from '@goalkeeper/sdk/layout';
import { Notes } from '@goalkeeper/sdk/ui';
import { Tooltip, TooltipContent, TooltipTrigger } from '@mastra/playground-ui/components/Tooltip';
import { Ellipsis, PanelLeft } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { matchPath, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router';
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
  // Pressed open on a page that leaves it out: kept until you move to another page.
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    setAsked(false);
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
  // The list column belongs beside the pages that ask for it; elsewhere the page takes the width.
  const wants = slots.routes.find(r => matchPath(r.path, pathname))?.list === true;
  const shown = layout.panel !== 'hidden' && (asked || (open && wants));
  const toggle = () => (wants ? setOpen(!open) : setAsked(!asked));
  // Only on arrival at the front door, once the choice is known.
  const [arrived, setArrived] = useState(() => location.pathname !== '/');
  useEffect(() => {
    if (arrived || layout.start === '/') return;
    setArrived(true);
    navigate(layout.start, { replace: true });
  }, [layout.start]);

  if (info.error instanceof Unauthorized) return <SignIn />;
  if (info.error) return <p className="p-8 text-sm text-muted-foreground">{info.error.message}</p>;
  // Before the app knows what is on: the frame's outline, so the first paint is not a blank page.
  if (!info.data)
    return (
      <div className="flex h-full gap-1 p-1.5" aria-busy="true">
        <div className="w-[68px] shrink-0" />
        <div className="flex-1 rounded-xl border border-border bg-background" />
      </div>
    );

  const flat = layout.rail === 'top' || layout.rail === 'bottom';
  // The tooltip opens away from the edge the rail sits on.
  const side = ({ left: 'right', right: 'left', top: 'bottom', bottom: 'top' } as const)[layout.rail];
  // Where one rail address sits under another, only the nearer one lights up.
  const exact = (to: string) => to === '/' || slots.rail.some(other => other.to !== to && other.to.startsWith(`${to}/`) && pathname.startsWith(other.to));
  const here = (to: string) => (exact(to) ? pathname === to : pathname === to || pathname.startsWith(`${to}/`));
  const icon = (item: (typeof slots.rail)[number]) => (
    <Tooltip key={item.id}>
      <TooltipTrigger
        render={props => (
          <NavLink
            {...props}
            to={item.to}
            end={exact(item.to)}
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
  // Beside the page, the first few places carry their names; the rest wait under More.
  const top = slots.rail.filter(i => i.placement !== 'bottom');
  const bottom = slots.rail.filter(i => i.placement === 'bottom');
  const named = top.slice(0, NAMED);
  const more = top.slice(NAMED);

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
        {flat ? (
          <nav className={`flex h-10 shrink-0 flex-row items-center gap-1 overflow-x-auto px-1 ${layout.rail === 'bottom' ? 'order-last' : ''}`}>
            {top.map(icon)}
            <div className="flex-1" />
            {bottom.map(icon)}
            {layout.panel !== 'hidden' && (
              <button
                className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-card"
                onClick={toggle}
                aria-label="Toggle the list"
                aria-pressed={shown}
              >
                <PanelLeft size={17} />
              </button>
            )}
          </nav>
        ) : (
          <nav
            aria-label="Places"
            className={`flex w-[68px] shrink-0 flex-col items-center gap-0.5 overflow-y-auto overflow-x-hidden py-1 ${layout.rail === 'right' ? 'order-last' : ''}`}
          >
            {named.map(item => (
              <NavLink
                key={item.id}
                to={item.to}
                end={exact(item.to)}
                className={({ isActive }) =>
                  `relative flex w-16 shrink-0 flex-col items-center gap-0.5 rounded-lg px-0.5 pb-1 pt-1.5 text-[10.5px] leading-tight transition-colors ${isActive ? 'bg-card font-medium text-foreground shadow-sm' : 'text-muted-foreground hover:bg-card/70 hover:text-foreground'}`
                }
              >
                <span className="relative">
                  <item.icon size={18} />
                  {item.badge && <item.badge />}
                </span>
                <span className={`w-full truncate text-center ${item.label.length > 10 ? 'text-[9.5px] tracking-tight' : ''}`} title={item.label}>{item.label}</span>
              </NavLink>
            ))}
            {more.length > 0 && <More items={more} here={here} side={layout.rail === 'right' ? 'left' : 'right'} />}
            <div className="min-h-2 flex-1" />
            {bottom.map(icon)}
            {layout.panel !== 'hidden' && (
              <button
                className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-card"
                onClick={toggle}
                aria-label="Toggle the list"
                aria-pressed={shown}
              >
                <PanelLeft size={17} />
              </button>
            )}
          </nav>
        )}
        <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl border border-border bg-background">
          {shown && (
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
      <Notes />
    </SlotsContext.Provider>
  );
}

/** How many places beside the page show their names; the rest are one press away under More. */
const NAMED = 7;

type RailEntry = ReturnType<typeof useSlots>['rail'][number];

/** The places past the named ones: one button, named after the page you are on when it is one of them. */
function More({ items, here, side }: { items: RailEntry[]; here: (to: string) => boolean; side: 'left' | 'right' }) {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const box = useRef<HTMLDivElement>(null);
  const current = items.find(i => here(i.to));
  const Icon = current?.icon ?? Ellipsis;
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    box.current?.querySelector<HTMLElement>('a')?.focus();
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen(!open)}
        className={`relative flex w-16 shrink-0 flex-col items-center gap-0.5 rounded-lg px-0.5 pb-1 pt-1.5 text-[10.5px] leading-tight transition-colors ${current || open ? 'bg-card font-medium text-foreground shadow-sm' : 'text-muted-foreground hover:bg-card/70 hover:text-foreground'}`}
      >
        <Icon size={18} />
        <span className={`w-full truncate text-center ${(current?.label.length ?? 0) > 10 ? 'text-[9.5px] tracking-tight' : ''}`} title={current?.label}>{current?.label ?? 'More'}</span>
      </button>
      {open && (
        <div
          role="menu"
          className={`fixed z-50 mt-[-44px] grid w-72 grid-cols-2 gap-0.5 rounded-xl border border-border bg-background p-1.5 shadow-lg ${side === 'right' ? 'ml-[68px]' : '-ml-[296px]'}`}
        >
          <p className="col-span-2 px-2 pb-1 pt-0.5 text-xs text-muted-foreground">More places</p>
          {items.map(item => (
            <NavLink
              key={item.id}
              to={item.to}
              role="menuitem"
              className={({ isActive }) =>
                `relative flex items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] outline-none transition-colors focus-visible:bg-muted ${isActive ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`
              }
            >
              <span className="relative shrink-0">
                <item.icon size={15} />
                {item.badge && <item.badge />}
              </span>
              <span className="truncate">{item.label}</span>
            </NavLink>
          ))}
        </div>
      )}
    </div>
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
