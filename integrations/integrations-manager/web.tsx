import { Button, Card, field, Labeled, Page, Problem } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi, useSend, useSlots } from '@goalkeeper/sdk/web';
import { Blocks, Settings as SettingsIcon } from 'lucide-react';
import { useState } from 'react';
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
  env: { name: string; description: string; required?: boolean; secret?: boolean; type?: string; set?: 'saved' | 'environment'; value?: string }[];
  missing: string[];
  failed?: string;
  hooks: string[];
  incidents: { hook: string; kind: string; message: string; at: number }[];
}

/** Every setting an integration declares, editable here without it writing any interface. */
function Configure({ integration }: { integration: Info }) {
  const [changed, setChanged] = useState<Record<string, string | null>>({});
  const save = useSend<void>(() => [`/integrations/${integration.id}/settings`, 'POST', { values: changed }]);
  return (
    <form className="mt-3 space-y-3" onSubmit={e => (e.preventDefault(), save.mutate(undefined, { onSuccess: () => setChanged({}) }))}>
      {integration.env.map(v => {
        const props = {
          className: field,
          'aria-label': v.name,
          'data-testid': v.name,
          value: changed[v.name] ?? v.value ?? '',
          placeholder: v.secret && v.set ? 'Saved. Type to replace it.' : v.required ? 'Required' : 'Optional',
          onChange: (e: { target: { value: string } }) => setChanged({ ...changed, [v.name]: e.target.value }),
        };
        return (
          <Labeled key={v.name} label={`${v.name}: ${v.description}`}>
            {v.type === 'json' ? (
              <textarea rows={4} {...props} />
            ) : v.type === 'boolean' ? (
              <select {...props}>
                <option value="">Default</option>
                <option value="true">Yes</option>
                <option value="false">No</option>
              </select>
            ) : (
              <input type={v.secret ? 'password' : 'text'} autoComplete="off" {...props} />
            )}
            {v.set && (
              <span className="text-xs text-muted-foreground">
                {v.set === 'saved' ? 'Saved here. ' : 'From the environment. '}
                {v.set === 'saved' && (
                  <button type="button" className="underline" onClick={() => setChanged({ ...changed, [v.name]: null })}>
                    {changed[v.name] === null ? 'Will be cleared' : 'Clear'}
                  </button>
                )}
              </span>
            )}
          </Labeled>
        );
      })}
      <Button variant="primary" size="sm" type="submit" disabled={!Object.keys(changed).length || save.isPending}>
        Save and reload
      </Button>
      <Problem error={save.error} />
    </form>
  );
}

function Integrations() {
  const [open, setOpen] = useState('');
  const integrations = useApi<Info[]>('/integrations');
  const toggle = useSend<Info>(p => [`/integrations/${p.id}`, 'POST', { enabled: !p.enabled }]);
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">Everything here is an integration, including what ships with it. Add your own in the integrations folder.</p>
      <Problem error={toggle.error} />
      {integrations.data?.map(p => (
        <Card key={p.id}>
          <div className="flex items-center justify-between gap-3">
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
            {p.failed && <p className="break-words text-xs text-red-700 dark:text-red-400">Did not start: {p.failed}</p>}
            {p.missing.length > 0 && <p className="text-xs text-amber-800 dark:text-amber-400">Not configured: set {p.missing.join(', ')}.</p>}
            {p.env.length > 0 && (
              <button className="text-xs underline" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? '' : p.id)}>
                Configure {p.name}
              </button>
            )}
          </div>
          {p.essential ? (
            <span className="shrink-0 text-xs text-muted-foreground">Essential</span>
          ) : (
            <Button size="sm" variant={p.enabled ? 'ghost' : 'primary'} onClick={() => toggle.mutate(p)}>
              {p.enabled ? 'Turn off' : 'Turn on'}
            </Button>
          )}
          </div>
          {open === p.id && <Configure integration={p} />}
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
