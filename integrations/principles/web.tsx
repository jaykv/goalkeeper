import { Button, Card, Empty, field, Labeled, Page, Problem } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi, useInProject, useProject, useSend } from '@goalkeeper/sdk/web';
import { Landmark } from 'lucide-react';
import { useState } from 'react';
import type { Principle } from './rules.ts';

const LABELS = {
  principle: 'Principle: every agent is told',
  goal: 'Goal: every agent is told',
  forbid: 'Forbid: matching tool calls are refused',
  protect: 'Protect: changes to matching files are not merged',
};

function Principles() {
  const found = useApi<Principle[]>('/principles');
  const inProject = useInProject();
  const projectId = useProject() || undefined;
  const list = inProject([...new Map(found.data?.map(p => [p.id, p])).values()], { shared: true });
  const [kind, setKind] = useState<Principle['kind']>('principle');
  const [text, setText] = useState('');
  const [pattern, setPattern] = useState('');
  const add = useSend<void>(() => ['/principles', 'POST', { kind, text, pattern, projectId }]);
  const remove = useSend<string>(id => [`/principles/${id}`, 'DELETE']);
  const rule = kind === 'forbid' || kind === 'protect';
  return (
    <Page title="Principles">
      <div className="mx-auto max-w-2xl space-y-3">
        <p className="text-sm text-muted-foreground">
          {projectId ? 'Added here, it applies to this project, on top of the organization’s.' : 'Added here, it applies to everything every agent does.'} Agents cannot change these.
        </p>
        {found.data && list.length === 0 && <Empty>Nothing yet. Start with what you would tell a new colleague.</Empty>}
        {list.map(p => (
          <Card key={p.id} className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm">{p.text}</p>
              <p className="break-all text-xs text-muted-foreground">
                {p.kind}
                {p.pattern && ` · ${p.pattern}`}
                {p.projectId ? ' · this project' : ' · organization'}
              </p>
            </div>
            <Button size="sm" variant="ghost" onClick={() => remove.mutate(p.id)}>
              Delete
            </Button>
          </Card>
        ))}
        <Card className="space-y-2">
          <Labeled label="Kind">
            <select className={field} value={kind} onChange={e => setKind(e.target.value as Principle['kind'])}>
              {Object.entries(LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Labeled>
          <Labeled label={rule ? 'Why (shown when it refuses)' : 'In your words'}>
            <textarea className={field} rows={2} placeholder={rule ? 'Migrations are reviewed by a person first' : 'Say how you know a change works, with the command you ran'} value={text} onChange={e => setText(e.target.value)} data-testid="principle-text" />
          </Labeled>
          {rule && (
            <Labeled label={kind === 'forbid' ? 'Regular expression over the tool name and input' : 'Path, for example migrations/** or *.lock'}>
              <input className={field} placeholder={kind === 'forbid' ? 'git push --force' : 'migrations/**'} value={pattern} onChange={e => setPattern(e.target.value)} />
            </Labeled>
          )}
          <Problem error={add.error} />
          <Button variant="primary" size="sm" data-testid="principle-add" disabled={!text.trim() || (rule && !pattern.trim()) || add.isPending} onClick={() => add.mutate(undefined, { onSuccess: () => (setText(''), setPattern('')) })}>
            Add
          </Button>
        </Card>
      </div>
    </Page>
  );
}

export default defineWebIntegration({
  rail: [{ id: 'principles', label: 'Principles', icon: Landmark, to: '/principles', order: 0.5 }],
  routes: [{ path: '/principles', element: <Principles /> }],
});
