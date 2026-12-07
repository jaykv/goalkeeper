import { Button, Card, field, Labeled, Problem, AskFirst } from '@goalkeeper/sdk/ui';
import { useApi, useProject, useSend } from '@goalkeeper/sdk/web';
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

export function Plugins() {
  const plugins = useApi<Info[]>('/plugins');
  const projectId = useProject() || undefined;
  const [source, setSource] = useState('');
  const install = useSend<void>(() => ['/plugins', 'POST', { source, projectId }]);
  const toggle = useSend<Info>(p => [`/plugins/${p.id}`, 'POST', { enabled: !p.enabled }]);
  const remove = useSend<string>(id => [`/plugins/${id}`, 'DELETE']);
  const add = () => install.mutate(undefined, { onSuccess: () => setSource('') });
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        A plugin gives your agents extra skills and tool servers, in the agent-plugins.org format. One arrives switched off: read what
        it would run first. Its servers run outside the sandbox.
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
              <AskFirst size="sm" variant="ghost" ask={`Remove ${p.id} and its data?`} yes="Remove" onYes={() => remove.mutate(p.id)}>
                Remove
              </AskFirst>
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
      {plugins.data?.length === 0 && <p className="text-sm text-muted-foreground">None installed yet.</p>}
      <Card className="space-y-2">
        <Labeled label="Folder (full path) or https git address">
          <input
            className={field}
            value={source}
            placeholder="/home/you/my-plugin or https://github.com/org/plugin.git"
            onChange={e => setSource(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && source.trim() && !install.isPending && add()}
            data-testid="plugin-source"
          />
        </Labeled>
        <Problem error={install.error ?? toggle.error} />
        <Button variant="primary" size="sm" disabled={!source.trim() || install.isPending} onClick={add}>
          Install
        </Button>
      </Card>
    </div>
  );
}
