import { Button, Card, Page, Problem } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi, useSend, useSlots } from '@goalkeeper/sdk/web';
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
  env: { name: string; description: string; required?: boolean }[];
  missing: string[];
  hooks: string[];
  incidents: { hook: string; kind: string; message: string; at: number }[];
}

function Integrations() {
  const integrations = useApi<Info[]>('/integrations');
  const toggle = useSend<Info>(p => [`/integrations/${p.id}`, 'POST', { enabled: !p.enabled }]);
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">Everything here is an integration, including what ships with it. Add your own in the integrations folder.</p>
      <Problem error={toggle.error} />
      {integrations.data?.map(p => (
        <Card key={p.id} className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium">{p.name}</p>
            <p className="text-xs text-muted-foreground">{p.description}</p>
            <p className="text-xs text-muted-foreground">
              {[p.hasServer && 'server', p.hasWeb && 'interface'].filter(Boolean).join(' + ')}
              {p.requires.length > 0 && ` · needs ${p.requires.join(', ')}`}
              {p.enabled && !p.active && !p.missing.length && ' · waiting for something it needs'}
            </p>
            {p.hooks.length > 0 && <p className="text-xs text-muted-foreground">Hooks: {p.hooks.join(' · ')}</p>}
            {p.incidents.length > 0 && (
              <p className="text-xs text-amber-800 dark:text-amber-400">
                Lately {p.incidents.at(-1)!.kind} at {p.incidents.at(-1)!.hook}: {p.incidents.at(-1)!.message}
              </p>
            )}
            {p.missing.length > 0 && <p className="text-xs text-amber-800 dark:text-amber-400">Not configured: set {p.missing.join(', ')} and restart.</p>}
            <p className="text-xs text-muted-foreground">
              {p.env.length > 0 && `reads ${p.env.map(v => v.name).join(', ')}`}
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

export default defineWebIntegration({
  rail: [
    { id: 'integrations', label: 'Integrations', icon: Blocks, to: '/settings/integrations', order: 1, placement: 'bottom' },
    { id: 'settings', label: 'Settings', icon: SettingsIcon, to: '/settings', order: 2, placement: 'bottom' },
  ],
  routes: [
    { path: '/settings', element: <Settings /> },
    { path: '/settings/:section', element: <Settings /> },
  ],
  settings: [{ id: 'integrations', label: 'Integrations', order: 9, Component: Integrations }],
});
