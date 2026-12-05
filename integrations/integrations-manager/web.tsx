import { Button, Card, field, Labeled, Page, Problem } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi, useSend, useSlots } from '@goalkeeper/sdk/web';
import { Blocks, Settings as SettingsIcon } from 'lucide-react';
import { useState } from 'react';
import { NavLink, useParams } from 'react-router';

interface Info {
  id: string;
  name: string;
  description: string;
  category?: string;
  requires: string[];
  essential: boolean;
  extra?: boolean;
  enabled: boolean;
  /** What turning it on also turns on. */
  turnsOn?: string[];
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

/** The order categories are listed in; any other comes after, alphabetically. */
const ORDER = ['Work', 'Code and review', 'Triggers and trackers', 'Agents and models', 'Goals and loops', 'Knowledge', 'Safety and governance', 'Connections', 'Make it yours', 'Foundation'];

type State = 'on' | 'off' | 'setup' | 'failed' | 'waiting';

const stateOf = (p: Info): State =>
  p.failed ? 'failed' : !p.enabled ? 'off' : p.missing.length ? 'setup' : p.active ? 'on' : 'waiting';

const BADGE: Record<State, { label: string; className: string }> = {
  on: { label: 'On', className: 'bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-300' },
  off: { label: 'Off', className: 'bg-muted text-muted-foreground' },
  setup: { label: 'Needs setup', className: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300' },
  failed: { label: 'Did not start', className: 'bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-300' },
  waiting: { label: 'Waiting', className: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300' },
};

const FILTERS: { id: 'all' | State; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'on', label: 'On' },
  { id: 'off', label: 'Off' },
  { id: 'setup', label: 'Needs setup' },
];

function Row({ p, open, setOpen, toggle }: { p: Info; open: boolean; setOpen: (open: boolean) => void; toggle: (p: Info) => void }) {
  const state = stateOf(p);
  return (
    <Card>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-medium">
            {p.name}
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-normal ${BADGE[state].className}`}>{BADGE[state].label}</span>
          </p>
          <p className="text-xs text-muted-foreground">{p.description}</p>
          <p className="text-xs text-muted-foreground">
            {[p.hasServer && 'server', p.hasWeb && 'interface'].filter(Boolean).join(' + ')}
            {p.requires.length > 0 && ` · needs ${p.requires.join(', ')}`}
            {state === 'waiting' && ' · waiting for something it needs'}
          </p>
          {!p.enabled && !!p.turnsOn?.length && <p className="text-xs text-muted-foreground">Turning it on also turns on {p.turnsOn.join(', ')}.</p>}
          {p.hooks.length > 0 && <p className="text-xs text-muted-foreground">Hooks: {p.hooks.join(' · ')}</p>}
          {p.incidents.length > 0 && (
            <p className="text-xs text-amber-800 dark:text-amber-400">
              Lately {p.incidents.at(-1)!.kind} at {p.incidents.at(-1)!.hook}: {p.incidents.at(-1)!.message}
            </p>
          )}
          {p.failed && <p className="break-words text-xs text-red-700 dark:text-red-400">Did not start: {p.failed}</p>}
          {p.missing.length > 0 && <p className="text-xs text-amber-800 dark:text-amber-400">Not configured: set {p.missing.join(', ')}.</p>}
          {p.env.length > 0 && (
            <button className="text-xs underline" aria-expanded={open} onClick={() => setOpen(!open)}>
              Configure {p.name}
            </button>
          )}
        </div>
        {p.essential ? (
          <span className="shrink-0 text-xs text-muted-foreground">Essential</span>
        ) : (
          <Button size="sm" variant={p.enabled ? 'ghost' : 'primary'} onClick={() => toggle(p)}>
            {p.enabled ? 'Turn off' : 'Turn on'}
          </Button>
        )}
      </div>
      {open && <Configure integration={p} />}
    </Card>
  );
}

function Integrations() {
  const [open, setOpen] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | State>('all');
  const integrations = useApi<Info[]>('/integrations');
  const toggle = useSend<Info>(p => [`/integrations/${p.id}`, 'POST', { enabled: !p.enabled }]);
  const all = integrations.data ?? [];
  const words = query.trim().toLowerCase();
  const shown = all.filter(
    p =>
      (filter === 'all' || stateOf(p) === filter || (filter === 'setup' && stateOf(p) === 'failed')) &&
      (!words || `${p.name} ${p.description} ${p.id} ${p.category ?? ''}`.toLowerCase().includes(words)),
  );
  const rank = (c: string) => (ORDER.includes(c) ? ORDER.indexOf(c) : ORDER.length);
  const groups = [...new Set(shown.map(p => p.category ?? 'Other'))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  const count = (state: State) => all.filter(p => stateOf(p) === state).length;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Everything here is an integration, including what ships with it. A new setup starts with only the essentials on, so it stays
        simple; {count('off')} more are off until you want them. Turn on what your team uses; add your own in the integrations folder.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <input className={`${field} max-w-xs`} aria-label="Find an integration" placeholder="Find an integration" value={query} onChange={e => setQuery(e.target.value)} />
        <div className="flex gap-1" role="group" aria-label="Show">
          {FILTERS.map(f => (
            <button
              key={f.id}
              aria-pressed={filter === f.id}
              className={`rounded-md px-2 py-1 text-xs ${filter === f.id ? 'bg-muted font-medium' : 'text-muted-foreground'}`}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
              {f.id !== 'all' && ` ${count(f.id) + (f.id === 'setup' ? count('failed') : 0)}`}
            </button>
          ))}
        </div>
      </div>
      <Problem error={toggle.error} />
      {integrations.data && !shown.length && <p className="text-sm text-muted-foreground">Nothing matches.</p>}
      {groups.map(group => (
        <section key={group} className="space-y-2">
          <h2 className="pt-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{group}</h2>
          {shown
            .filter(p => (p.category ?? 'Other') === group)
            .map(p => (
              <Row key={p.id} p={p} open={open === p.id} setOpen={o => setOpen(o ? p.id : '')} toggle={p => toggle.mutate(p)} />
            ))}
        </section>
      ))}
    </div>
  );
}

/** On a narrow window the section list scrolls sideways: keep the open section in sight. */
const keepInView = (el: HTMLAnchorElement | null) => el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });

function Settings() {
  const { section } = useParams();
  const { settings } = useSlots();
  const current = settings.find(s => s.id === section) ?? settings[0];
  return (
    <Page title="Settings">
      <div className="flex flex-col gap-4 md:flex-row md:gap-6">
        {/* Sections under their group's heading, groups in the order their first section comes. */}
        <nav className="flex shrink-0 gap-1 overflow-x-auto md:w-44 md:flex-col md:gap-0 md:space-y-3 md:overflow-visible">
          {[...new Set(settings.map(s => s.group ?? 'Other'))].map(group => (
            <div key={group} className="flex shrink-0 gap-1 md:block md:space-y-0.5">
              <p className="hidden px-2 pb-0.5 text-xs text-muted-foreground md:block">{group}</p>
              {settings
                .filter(s => (s.group ?? 'Other') === group)
                .map(s => (
                  <NavLink
                    key={s.id}
                    to={`/settings/${s.id}`}
                    ref={s === current ? keepInView : undefined}
                    className={`block shrink-0 whitespace-nowrap rounded-md px-2 py-1 text-sm transition-colors ${s === current ? 'bg-muted' : 'text-muted-foreground hover:text-foreground'}`}
                  >
                    {s.label}
                  </NavLink>
                ))}
            </div>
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
  settings: [{ id: 'integrations', label: 'Integrations', group: 'This app', order: 9, Component: Integrations }],
});
