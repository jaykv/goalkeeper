/** The frame: icon rail, list column, main area. Everything inside comes from integrations. */
import { SlotsContext, Unauthorized, useApi, type WebIntegration } from '@goalkeeper/sdk/web';
import { PanelLeft } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { NavLink, Route, Routes, useLocation } from 'react-router';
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
  const active = (info.data ?? []).filter(p => p.active).map(p => p.id);
  const key = active.join(',');
  const slots = useMemo(() => collect(key ? key.split(',') : [], byId), [key]);

  if (info.error instanceof Unauthorized) return <SignIn />;
  if (info.error) return <p className="p-8 text-sm text-muted-foreground">{info.error.message}</p>;
  if (!info.data) return null;

  const icon = (item: (typeof slots.rail)[number]) => (
    <NavLink
      key={item.id}
      to={item.to}
      // Where one rail address sits under another, only the nearer one lights up.
      end={item.to === '/' || slots.rail.some(other => other.to !== item.to && other.to.startsWith(`${item.to}/`) && pathname.startsWith(other.to))}
      title={item.label}
      aria-label={item.label}
      className={({ isActive }) =>
        `grid size-8 place-items-center rounded-lg ${isActive ? 'bg-card text-foreground' : 'text-muted-foreground hover:bg-card'}`
      }
    >
      <item.icon size={17} />
    </NavLink>
  );

  return (
    <SlotsContext.Provider value={slots}>
      <div className="flex h-full gap-1 p-1.5">
        <nav className="flex w-10 shrink-0 flex-col items-center gap-1 py-1">
          {slots.rail.filter(i => i.placement !== 'bottom').map(icon)}
          <div className="flex-1" />
          {slots.rail.filter(i => i.placement === 'bottom').map(icon)}
          <button
            className="grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-card"
            onClick={() => setOpen(!open)}
            aria-label="Toggle the list"
          >
            <PanelLeft size={17} />
          </button>
        </nav>
        <div className="relative flex min-w-0 flex-1 overflow-hidden rounded-xl border border-border bg-background">
          {open && (
            <aside className="absolute inset-y-0 left-0 z-20 flex w-64 shrink-0 flex-col overflow-y-auto border-r border-border bg-background p-2 md:static">
              {slots.panel.map(({ id, Component }) => (
                <Component key={id} />
              ))}
            </aside>
          )}
          <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
            <Routes>
              {slots.routes.map(route => (
                <Route key={route.path} path={route.path} element={route.element} />
              ))}
              <Route path="*" element={<p className="p-8 text-sm text-muted-foreground">Nothing here. An integration may be off.</p>} />
            </Routes>
          </main>
        </div>
      </div>
    </SlotsContext.Provider>
  );
}
