import type { Project } from '@goalkeeper/sdk';
import { Button, Card, Empty, field, Labeled, Page, Problem } from '@goalkeeper/sdk/ui';
import { useApi, useProject, useSend, useSlots } from '@goalkeeper/sdk/web';
import { FileText, Lightbulb, Lock, LockOpen, MessageSquareQuote, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { commandCould, readBack, type Standard } from './standards.ts';

interface Found {
  org: Standard[];
  codebase: Standard[];
  from: 'goalkeeper' | 'repository' | 'new';
  suggestions: { org: string[]; codebase: string[] };
  repos: { id: string; name: string; has: boolean; written: boolean }[];
}

interface Written {
  org: number;
  codebase: number;
  repos: { id: string; name: string; result: 'merged' | 'pushed' | 'unchanged' | 'failed'; branch?: string; detail?: string }[];
}

function Step({ n, title, why, children }: { n: number; title: string; why: string; children: ReactNode }) {
  return (
    <section className="space-y-3" aria-labelledby={`standards-step-${n}`}>
      <div className="flex gap-3">
        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-xs font-medium tabular-nums">{n}</span>
        <div>
          <h2 id={`standards-step-${n}`} className="text-sm font-medium">{title}</h2>
          <p className="text-xs text-muted-foreground">{why}</p>
        </div>
      </div>
      <div className="space-y-2 pl-9">{children}</div>
    </section>
  );
}

/** One list of standards: each a line you can word, lock or drop, with tap-to-add starting points. */
function List({ name, list, set, suggestions, gates }: { name: string; list: Standard[]; set: (next: Standard[]) => void; suggestions: string[]; gates: boolean }) {
  const [draft, setDraft] = useState('');
  const has = (text: string) => list.some(s => s.text.toLowerCase() === text.toLowerCase());
  const add = (text: string) => text.trim() && !has(text.trim()) && set([...list, { text: text.trim(), locked: false }]);
  const left = suggestions.filter(s => !has(s));
  return (
    <div className="space-y-2" data-testid={`standards-${name}`}>
      {left.length > 0 && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Starting points">
          {left.map(s => (
            <button key={s} type="button" onClick={() => add(s)} className="rounded-full border border-border px-2.5 py-0.5 text-left text-xs hover:border-foreground/40" data-testid="standards-suggestion">
              + {s}
            </button>
          ))}
        </div>
      )}
      {list.map((s, i) => (
        <div key={i} className="space-y-1">
          <div className="flex items-start gap-1.5">
            <textarea
              className={`${field} resize-none`}
              rows={Math.max(1, Math.ceil(s.text.length / 64))}
              value={s.text}
              aria-label={`Standard ${i + 1}`}
              onChange={e => set(list.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
            />
            <Button
              size="sm"
              variant="ghost"
              onClick={() => set(list.map((x, j) => (j === i ? { ...x, locked: !x.locked } : x)))}
              title={s.locked ? 'Locked: holds for everyone. Press to make it a default.' : 'Default: people may lean away. Press to lock it for everyone.'}
              data-testid="standard-lock"
            >
              {s.locked ? <Lock size={14} /> : <LockOpen size={14} />}
              <span className="w-14 text-left">{s.locked ? 'Locked' : 'Default'}</span>
            </Button>
            <Button size="sm" variant="ghost" onClick={() => set(list.filter((_, j) => j !== i))} aria-label="Remove">
              <X size={14} />
            </Button>
          </div>
          {gates && commandCould(s.text) && (
            <p className="flex items-start gap-1.5 text-xs text-amber-800 dark:text-amber-400" role="note">
              <Lightbulb size={13} className="mt-px shrink-0" /> A command could hold this. Make it one of the{' '}
              <Link className="underline" to="/settings/gates">
                gates
              </Link>{' '}
              too, so it holds every time instead of when an agent remembers.
            </p>
          )}
        </div>
      ))}
      <div className="flex gap-1.5">
        <input
          className={field}
          placeholder="In your own words, one standard per line"
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && (add(draft), setDraft(''))}
          data-testid={`standards-${name}-new`}
        />
        <Button size="sm" variant="ghost" disabled={!draft.trim()} onClick={() => (add(draft), setDraft(''))}>
          Add
        </Button>
      </div>
    </div>
  );
}

const DONE: Record<Written['repos'][number]['result'], string> = {
  merged: 'merged into your checked-out branch',
  pushed: 'pushed as a branch for review',
  unchanged: 'already up to date',
  failed: 'not written',
};

export function StandardsPage() {
  const current = useProject();
  const projects = useApi<Project[]>('/projects', { interval: false });
  const [chosen, setChosen] = useState('');
  const projectId = current || chosen || projects.data?.[0]?.id || '';
  const project = projects.data?.find(p => p.id === projectId);
  const found = useApi<Found>(`/standards?projectId=${encodeURIComponent(projectId)}`, { enabled: !!projectId, interval: false });
  const [org, setOrg] = useState<Standard[]>([]);
  const [codebase, setCodebase] = useState<Standard[]>([]);
  // The lists start from what is saved, once per project; after that they are the person's to edit.
  useEffect(() => {
    if (!found.data) return;
    setOrg(found.data.org);
    setCodebase(found.data.codebase);
  }, [projectId, found.data?.from]); // eslint-disable-line react-hooks/exhaustive-deps
  const gates = useSlots().settings.some(s => s.id === 'gates');
  const write = useSend<void, Written>(() => ['/standards', 'POST', { projectId, org, codebase }]);
  const heard = readBack({ org, codebase }, project?.name ?? 'this project');
  const repos = found.data?.repos ?? [];
  const ready = !!projectId && (org.some(s => s.text.trim()) || codebase.some(s => s.text.trim())) && repos.length > 0;
  return (
    <Page width="5xl" title="Team standards">
      <div className="mx-auto grid max-w-5xl gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-6">
          <p className="text-sm text-muted-foreground">
            How your team likes things done, written once. Mark each one <b>locked</b> (it holds for everyone) or <b>default</b> (how we work unless the person an agent works
            for leans another way in their own taste). Every agent is told them, and they go into the repository’s {'AGENTS.md'}, where other tools read them too.
          </p>
          {projects.data?.length === 0 && (
            <Empty>
              Standards belong to a codebase, so start with a <Link className="underline" to="/projects">project</Link> and its repositories.
            </Empty>
          )}
          {!current && (projects.data?.length ?? 0) > 1 && (
            <Labeled label="Project">
              <select className={field} value={projectId} onChange={e => setChosen(e.target.value)} data-testid="standards-project">
                {projects.data!.map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Labeled>
          )}
          {found.data?.from === 'repository' && <p className="text-xs text-muted-foreground">Read from the standards already in {'AGENTS.md'}. Change what you like, then write them back.</p>}
          {found.data && (
            <>
              <Step n={1} title="Your organization" why="What holds in every team and every repository: how you know a change works, what always goes through a person, how you write it up. Tap a starting point or say it yourself.">
                <List name="org" list={org} set={setOrg} suggestions={found.data.suggestions.org} gates={gates} />
              </Step>
              <Step n={2} title={`This codebase${project ? `: ${project.name}` : ''}`} why="Conventions for these repositories only. The starting points come from the commands they already have, so each one can be checked.">
                <List name="codebase" list={codebase} set={setCodebase} suggestions={found.data.suggestions.codebase} gates={gates} />
              </Step>
              <Step n={3} title="Write them down" why="One section of AGENTS.md is goalkeeper’s; the rest of the file stays as it is. Run this again any time to change them.">
                {repos.length === 0 ? (
                  <p className="text-sm text-muted-foreground">This project has no repositories yet.</p>
                ) : (
                  <ul className="space-y-0.5 text-sm">
                    {repos.map(r => (
                      <li key={r.id} className="flex items-center gap-1.5">
                        <FileText size={13} className="shrink-0 text-muted-foreground" /> {r.name}/AGENTS.md
                        <span className="text-xs text-muted-foreground">{r.written ? 'updates the standards section' : r.has ? 'adds a section at the end' : 'creates it'}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <Problem error={write.error} />
                <Button variant="primary" disabled={!ready || write.isPending} onClick={() => write.mutate()} data-testid="standards-write">
                  {write.isPending ? 'Writing…' : 'Write the standards'}
                </Button>
                {write.data && (
                  <Card className="space-y-1 text-sm" data-testid="standards-written">
                    <p>
                      {write.data.org} for the organization and {write.data.codebase} for this codebase are on the{' '}
                      <Link className="underline" to="/principles">
                        Principles
                      </Link>{' '}
                      page now.
                    </p>
                    {write.data.repos.map(r => (
                      <p key={r.id} className={r.result === 'failed' ? 'text-red-700 dark:text-red-400' : 'text-muted-foreground'}>
                        {r.name}: {DONE[r.result]}
                        {r.detail ? `. ${r.detail}` : ''}
                      </p>
                    ))}
                  </Card>
                )}
              </Step>
            </>
          )}
        </div>
        <aside className="lg:sticky lg:top-0 lg:self-start">
          <Card className="space-y-2" data-testid="standards-read-back">
            <p className="flex items-center gap-1.5 text-sm font-medium">
              <MessageSquareQuote size={15} /> What every agent will hear
            </p>
            {!heard.locked.length && !heard.defaults.length && <p className="text-sm text-muted-foreground">Nothing yet.</p>}
            {heard.locked.length > 0 && (
              <>
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Always, whoever I work for</p>
                <ul className="space-y-1.5 text-sm">
                  {heard.locked.map(l => (
                    <li key={l} className="border-l-2 border-foreground pl-2">
                      {l}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {heard.defaults.length > 0 && (
              <>
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Unless the person I work for says otherwise</p>
                <ul className="space-y-1.5 text-sm">
                  {heard.defaults.map(l => (
                    <li key={l} className="border-l-2 border-border pl-2">
                      {l}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Card>
        </aside>
      </div>
    </Page>
  );
}
