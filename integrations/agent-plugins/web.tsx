import { Button, Card, field, Labeled, Problem } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi, useProject, useSend } from '@goalkeeper/sdk/web';
import { useState } from 'react';

interface Info {
  id: string;
  source: string;
  enabled: boolean;
  projectId?: string;
  description?: string;
  version?: string;
  skills: { name: string; description: string }[];
  servers: { name: string; runs: string }[];
  problems: string[];
}

function Plugins() {
  const plugins = useApi<Info[]>('/plugins');
  const projectId = useProject() || undefined;
  const [source, setSource] = useState('');
  const install = useSend<void>(() => ['/plugins', 'POST', { source, projectId }]);
  const toggle = useSend<Info>(p => [`/plugins/${p.id}`, 'POST', { enabled: !p.enabled }]);
  const remove = useSend<string>(id => [`/plugins/${id}`, 'DELETE']);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Plugins in the agent-plugins.org format. One arrives switched off: read what it would run first. Its servers run outside the sandbox.
      </p>
      {plugins.data?.map(p => (
        <Card key={p.id} className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-medium">
              {p.id} {p.version && <span className="text-xs text-muted-foreground">{p.version}</span>}
            </p>
            <div className="flex gap-1">
              <Button size="sm" variant={p.enabled ? 'ghost' : 'primary'} onClick={() => toggle.mutate(p)}>
                {p.enabled ? 'Turn off' : 'Turn on'}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => confirm(`Remove ${p.id} and its data?`) && remove.mutate(p.id)}>
                Remove
              </Button>
            </div>
          </div>
          <p className="break-words text-xs text-muted-foreground">
            {p.description} {p.projectId && '· this project only'}
          </p>
          {p.skills.map(s => (
            <p key={s.name} className="text-xs">
              Skill <code>!{s.name}</code>: {s.description}
            </p>
          ))}
          {p.servers.map(s => (
            <p key={s.name} className="break-all text-xs">
              Server <b>{s.name}</b> runs <code>{s.runs}</code>
            </p>
          ))}
          {p.problems.map(problem => (
            <p key={problem} className="break-words text-xs text-amber-800 dark:text-amber-400">
              {problem}
            </p>
          ))}
        </Card>
      ))}
      <Card className="space-y-2">
        <Labeled label="Folder (full path) or https git address">
          <input className={field} value={source} onChange={e => setSource(e.target.value)} data-testid="plugin-source" />
        </Labeled>
        <Problem error={install.error ?? toggle.error} />
        <Button variant="primary" size="sm" disabled={install.isPending} onClick={() => install.mutate(undefined, { onSuccess: () => setSource('') })}>
          Install
        </Button>
      </Card>
    </div>
  );
}

export default defineWebIntegration({ settings: [{ id: 'plugins', label: 'Agent plugins', group: 'Agents', order: 4, Component: Plugins }] });
