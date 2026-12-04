/** The frame: icon rail, list column, main area. Everything inside comes from plugins. */
import { SlotsContext, useApi, type WebPlugin } from '@goalkeeper/sdk/web';
import { PanelLeft } from 'lucide-react';
import { useMemo, useState } from 'react';
import { NavLink, Route, Routes } from 'react-router';
import { collect } from './slots.ts';

const modules = import.meta.glob<{ default: WebPlugin }>('../../../plugins/*/web.tsx', { eager: true });
const byId = Object.fromEntries(Object.entries(modules).map(([path, m]) => [path.split('/').at(-2)!, m.default]));

interface PluginInfo {
  id: string;
  active: boolean;
}

export function Shell() {
  const info = useApi<PluginInfo[]>('/plugins', { interval: 5000 });
  const [collapsed, setCollapsed] = useState(false);
  const active = (info.data ?? []).filter(p => p.active).map(p => p.id);
  const key = active.join(',');
  const slots = useMemo(() => collect(key ? key.split(',') : [], byId), [key]);

  if (info.error) return <p className="p-8 text-sm text-muted-foreground">{info.error.message}</p>;
  if (!info.data) return null;

  const icon = (item: (typeof slots.rail)[number]) => (
    <NavLink
      key={item.id}
      to={item.to}
      end={item.to === '/'}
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
            onClick={() => setCollapsed(!collapsed)}
            aria-label="Toggle the list"
          >
            <PanelLeft size={17} />
          </button>
        </nav>
        <div className="flex min-w-0 flex-1 overflow-hidden rounded-xl border border-border bg-background">
          {!collapsed && (
            <aside className="hidden w-64 shrink-0 flex-col overflow-y-auto border-r border-border p-2 md:flex">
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
              <Route path="*" element={<p className="p-8 text-sm text-muted-foreground">Nothing here. A plugin may be off.</p>} />
            </Routes>
          </main>
        </div>
      </div>
    </SlotsContext.Provider>
  );
}
