import { Button, Card, Page, Problem } from '@goalkeeper/sdk/ui';
import { defineWebPlugin, useApi, useSend, useSlots } from '@goalkeeper/sdk/web';
import { Blocks, Settings as SettingsIcon } from 'lucide-react';
import { NavLink, useParams } from 'react-router';

interface Info {
  id: string;
  name: string;
  description: string;
  requires: string[];
  essential: boolean;
  enabled: boolean;
  active: boolean;
  hasServer: boolean;
  hasWeb: boolean;
}

function Plugins() {
  const plugins = useApi<Info[]>('/plugins');
  const toggle = useSend<Info>(p => [`/plugins/${p.id}`, 'POST', { enabled: !p.enabled }]);
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">Everything here is a plugin, including what ships with it. Add your own in the plugins folder.</p>
      <Problem error={toggle.error} />
      {plugins.data?.map(p => (
        <Card key={p.id} className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium">{p.name}</p>
            <p className="text-xs text-muted-foreground">{p.description}</p>
            <p className="text-xs text-muted-foreground">
              {[p.hasServer && 'server', p.hasWeb && 'interface'].filter(Boolean).join(' + ')}
              {p.requires.length > 0 && ` · needs ${p.requires.join(', ')}`}
              {p.enabled && !p.active && ' · waiting for something it needs'}
            </p>
          </div>
          {p.essential ? (
            <span className="shrink-0 text-xs text-muted-foreground">Essential</span>
          ) : (
            <Button size="sm" variant={p.enabled ? 'ghost' : 'primary'} onClick={() => toggle.mutate(p)}>
              {p.enabled ? 'Turn off' : 'Turn on'}
            </Button>
          )}
        </Card>
      ))}
    </div>
  );
}

function Settings() {
  const { section } = useParams();
  const { settings } = useSlots();
  const current = settings.find(s => s.id === section) ?? settings[0];
  return (
    <Page title="Settings">
      <div className="flex gap-6">
        <nav className="w-40 shrink-0 space-y-1">
          {settings.map(s => (
            <NavLink key={s.id} to={`/settings/${s.id}`} className={`block rounded-md px-2 py-1 text-sm ${s === current ? 'bg-muted' : ''}`}>
              {s.label}
            </NavLink>
          ))}
        </nav>
        <div className="min-w-0 max-w-2xl flex-1">{current && <current.Component />}</div>
      </div>
    </Page>
  );
}

export default defineWebPlugin({
  rail: [
    { id: 'plugins', label: 'Plugins', icon: Blocks, to: '/settings/plugins', order: 1, placement: 'bottom' },
    { id: 'settings', label: 'Settings', icon: SettingsIcon, to: '/settings', order: 2, placement: 'bottom' },
  ],
  routes: [
    { path: '/settings', element: <Settings /> },
    { path: '/settings/:section', element: <Settings /> },
  ],
  settings: [{ id: 'plugins', label: 'Plugins', order: 9, Component: Plugins }],
});
