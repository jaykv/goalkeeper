import { AskFirst, Button, Card, Empty, field, Labeled, Page, Problem, Segmented } from '@goalkeeper/sdk/ui';
import { useApi, useInProject, useProject, useSend, useSlots } from '@goalkeeper/sdk/web';
import { Landmark, Lock, LockOpen } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { RuleOutcome } from '../outcomes/ui.tsx';
import type { Principle } from './rules.ts';

const LABELS = {
  principle: 'Principle: every agent is told',
  goal: 'Goal: every agent is told',
  forbid: 'Forbid: matching tool calls are refused',
  protect: 'Protect: changes to matching files are not merged',
};

/** One plain line: what it does, where, and whether a person's taste may lean away. */
function meta(p: Principle) {
  const where = p.projectId ? 'in this project' : 'everywhere';
  if (p.kind === 'forbid') return `Refuses tool calls matching ${p.pattern} ${where}`;
  if (p.kind === 'protect') return `Holds back merges touching ${p.pattern} ${where}`;
  const what = p.kind === 'goal' ? 'A goal every agent is told' : 'Every agent is told';
  return `${what} ${where} · ${p.locked ? 'locked for everyone' : 'people may lean away from it'}${p.from === 'standards' ? ' · in AGENTS.md' : ''}`;
}

export function Principles() {
  const found = useApi<Principle[]>('/principles');
  const inProject = useInProject();
  const projectId = useProject() || undefined;
  const list = inProject([...new Map(found.data?.map(p => [p.id, p])).values()], { shared: true });
  const [kind, setKind] = useState<Principle['kind']>('principle');
  const [text, setText] = useState('');
  const [pattern, setPattern] = useState('');
  const [locked, setLocked] = useState(false);
  const add = useSend<void>(() => ['/principles', 'POST', { kind, text, pattern, projectId, locked }]);
  const lock = useSend<Principle>(p => [`/principles/${p.id}/lock`, 'POST', { locked: !p.locked }]);
  const remove = useSend<string>(id => [`/principles/${id}`, 'DELETE']);
  const rule = kind === 'forbid' || kind === 'protect';
  // A principle is judgment an agent is told; with evals on, it can be put to the test.
  const evals = useSlots().settings.some(s => s.id === 'evals');
  const standards = useSlots().routes.some(r => r.path === '/standards');
  return (
    <Page width="2xl" title="Principles">
      <div className="mx-auto max-w-2xl space-y-3">
        <p className="text-sm text-muted-foreground">
          {projectId ? 'Added here, it applies to this project, on top of the organization’s.' : 'Added here, it applies to everything every agent does.'} Agents cannot change these.
          {' '}A locked principle holds for everyone. The rest are defaults: each person may lean away from them in their own taste.
        </p>
        <p className="text-sm text-muted-foreground" data-testid="principles-commands-decide">
          If a command can decide it, a command decides it. Before telling agents something, ask whether a type, a lint rule or a test could hold it instead, and make it one of the
          repository’s <Link className="underline" to="/settings/gates">gates</Link>: a check holds every time, costs nothing to read, and no agent can talk its way past it.
        </p>
        {standards && (
          <p className="text-sm" data-testid="principles-standards">
            <Link className="underline" to="/standards">
              Set up team standards
            </Link>{' '}
            <span className="text-muted-foreground">in a short interview: your organization’s and this codebase’s, each locked or a default, written into the repository’s AGENTS.md too.</span>
          </p>
        )}
        {found.data && list.length === 0 && <Empty>Nothing yet. Start with what you would tell a new colleague.</Empty>}
        {list.map(p => (
          <Card key={p.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <div className="min-w-0 flex-1 basis-0">
              <p className="text-sm">{p.text}</p>
              <p className="break-words text-xs text-muted-foreground">
                {meta(p)}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {evals && p.kind === 'principle' && (
                <Button size="sm" variant="ghost" render={<Link to={`/settings/evals?subject=${encodeURIComponent(p.text)}`} />} title="Run real tasks with and without it, scored by a command" data-testid="principle-eval">
                  Does it help?
                </Button>
              )}
              {(p.kind === 'principle' || p.kind === 'goal') && (
                <Button size="sm" variant="ghost" onClick={() => lock.mutate(p)} title={p.locked ? 'Let people’s taste lean away from it' : 'Hold it for everyone'} data-testid="principle-lock">
                  {/* The button names what it does; the line beside it says how things stand. */}
                  {p.locked ? <LockOpen size={14} /> : <Lock size={14} />}
                  {p.locked ? 'Unlock' : 'Lock for everyone'}
                </Button>
              )}
              <AskFirst size="sm" variant="ghost" ask="Delete this? Agents stop being told it." yes="Delete" onYes={() => remove.mutate(p.id)}>
                Delete
              </AskFirst>
            </div>
            {(p.kind === 'principle' || p.kind === 'goal') && <RuleOutcome kind="principle" id={p.id} />}
          </Card>
        ))}
        <Card className="space-y-2">
          <p className="text-sm font-medium">Add one</p>
          <Segmented
            label="Kind"
            value={kind}
            options={(Object.keys(LABELS) as Principle['kind'][]).map(value => ({ value, label: LABELS[value].split(':')[0]! }))}
            onChange={setKind}
          />
          <p className="text-xs text-muted-foreground">{LABELS[kind].split(': ')[1]!.replace(/^./, c => c.toUpperCase())}.</p>
          <Labeled label={rule ? 'Why (shown when it refuses)' : 'In your words'}>
            <textarea className={field} rows={2} placeholder={rule ? 'Migrations are reviewed by a person first' : 'Say how you know a change works, with the command you ran'} value={text} onChange={e => setText(e.target.value)} data-testid="principle-text" />
          </Labeled>
          {rule && (
            <Labeled label={kind === 'forbid' ? 'Regular expression over the tool name and input' : 'Path, for example migrations/** or *.lock'}>
              <input className={field} placeholder={kind === 'forbid' ? 'git push --force' : 'migrations/**'} value={pattern} onChange={e => setPattern(e.target.value)} />
            </Labeled>
          )}
          {!rule && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={locked} onChange={e => setLocked(e.target.checked)} data-testid="principle-locked" />
              Locked: nobody’s own taste may lean away from it
            </label>
          )}
          <Problem error={add.error ?? lock.error} />
          <Button variant="primary" size="sm" data-testid="principle-add" disabled={!text.trim() || (rule && !pattern.trim()) || add.isPending} onClick={() => add.mutate(undefined, { onSuccess: () => (setText(''), setPattern('')) })}>
            Add
          </Button>
        </Card>
      </div>
    </Page>
  );
}
