import { AskFirst, ago, Button, Card, Empty, field, Labeled, Page, Problem, Segmented } from '@goalkeeper/sdk/ui';
import { useApi, useInProject, useProject, useSend } from '@goalkeeper/sdk/web';
import { BookMarked, Search } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { Repo } from '../repos/api.ts';
import { useCurrentRepo } from '../repos/ui.tsx';
import type { Hit } from './api.ts';
import type { Note, Usage } from './brief.ts';

type Listed = Note & { usage?: Usage };
interface Briefing {
  parts: { label: string; text: string; tokens: number }[];
  tokens: number;
  knowledge: { full: string[]; named: { id: string; why: 'lookup' | 'no room' }[]; limit: number };
}

const REACH = {
  always: { label: 'Every agent reads it', detail: 'Given in full at the start of every turn it applies to.' },
  lookup: { label: 'Looked up when it matters', detail: 'Agents see only its title, and search for it when the task touches it. Costs nothing until then.' },
};

const pill = 'inline-flex items-center rounded-full border border-border px-2 py-0.5 text-[11px] leading-4 text-muted-foreground';

/** Where an agent's knowledge comes from, each with a count and a way there. */
function Sources({ notes, playbooks }: { notes: number; playbooks: number }) {
  const principles = useApi<unknown[]>('/principles', { interval: false });
  const dreams = useApi<{ memories: { status: string }[]; skills: { status: string }[] }>('/dreams', { interval: false });
  const items: { name: string; count?: number; what: string; to?: string }[] = [
    { name: 'Principles', count: principles.data?.length, what: 'Told first, and rules are enforced', to: principles.data ? '/principles' : undefined },
    { name: 'Notes', count: notes, what: 'What you want agents to know' },
    { name: 'Playbooks', count: playbooks, what: 'Start a message with /name to use one' },
    {
      name: 'Learned memory',
      count: dreams.data?.memories.filter(m => m.status === 'active').length,
      what: 'What agents learned, checked against the record',
      to: dreams.data ? '/dreams' : undefined,
    },
  ];
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="knowledge-sources">
      {items.map(i => {
        const body = (
          <>
            <p className="flex items-baseline justify-between gap-2 text-sm font-medium">
              {i.name}
              <span className="tabular-nums text-muted-foreground">{i.count ?? '–'}</span>
            </p>
            <p className="text-xs text-muted-foreground">{i.what}</p>
          </>
        );
        return i.to ? (
          <Link key={i.name} to={i.to} className="rounded-xl border border-border bg-card p-3 hover:border-foreground/30">
            {body}
          </Link>
        ) : (
          <div key={i.name} className="rounded-xl border border-border bg-card p-3">
            {body}
          </div>
        );
      })}
    </div>
  );
}

function Uses({ usage, kind }: { usage?: Usage; kind: Note['kind'] }) {
  if (!usage || !(usage.briefed || usage.found || usage.called)) return <span>Not used yet</span>;
  const parts = [
    usage.briefed > 0 && `read in ${usage.briefed} turn${usage.briefed === 1 ? '' : 's'}`,
    usage.found > 0 && `found ${usage.found} time${usage.found === 1 ? '' : 's'}`,
    kind === 'playbook' && usage.called > 0 && `called ${usage.called} time${usage.called === 1 ? '' : 's'}`,
  ].filter(Boolean);
  return (
    <span>
      {parts.join(', ').replace(/^./, c => c.toUpperCase())}
      {usage.lastAt && `, last ${ago(usage.lastAt)}`}
    </span>
  );
}

function NoteCard({ note, where, named }: { note: Listed; where: string; named?: 'lookup' | 'no room' }) {
  const [draft, setDraft] = useState<{ title: string; body: string; reach: 'always' | 'lookup' }>();
  const save = useSend<object>(body => [`/knowledge/${note.id}`, 'POST', body]);
  const remove = useSend<void>(() => [`/knowledge/${note.id}`, 'DELETE']);
  const reach = note.reach ?? 'always';
  const status =
    note.kind === 'playbook' ? 'Playbook' : named === 'no room' ? 'Named only: no room left' : REACH[reach].label;
  if (draft)
    return (
      <Card className="space-y-2">
        <input className={field} aria-label="Title" value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} />
        <textarea className={field} aria-label="Text" rows={5} value={draft.body} onChange={e => setDraft({ ...draft, body: e.target.value })} />
        {note.kind === 'note' && <ReachPicker value={draft.reach} onChange={reach => setDraft({ ...draft, reach })} />}
        <Problem error={save.error} />
        <div className="flex gap-1">
          <Button size="sm" variant="primary" onClick={() => save.mutate(draft, { onSuccess: () => setDraft(undefined) })}>Save</Button>
          <Button size="sm" variant="ghost" onClick={() => setDraft(undefined)}>Cancel</Button>
        </div>
      </Card>
    );
  return (
    <Card className="space-y-1.5">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-sm font-medium">{note.kind === 'playbook' ? `!${note.title}` : note.title}</p>
        <div className="flex shrink-0 gap-1">
          <Button size="sm" variant="ghost" onClick={() => setDraft({ title: note.title, body: note.body, reach })}>Edit</Button>
          <AskFirst size="sm" variant="ghost" ask={`Delete “${note.title}”? Agents stop being told it.`} yes="Delete" onYes={() => remove.mutate(undefined)}>Delete</AskFirst>
        </div>
      </div>
      <p className="line-clamp-3 whitespace-pre-wrap text-xs text-muted-foreground">{note.body}</p>
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <span className={`${pill} ${named === 'no room' ? 'border-amber-500/60 text-amber-800 dark:text-amber-400' : ''}`}>{status}</span>
        <span className={pill}>{where}</span>
        {note.origin === 'dream' && <span className={pill}>Learned by a dream</span>}
        <span>·</span>
        <Uses usage={note.usage} kind={note.kind} />
      </div>
    </Card>
  );
}

function ReachPicker({ value, onChange }: { value: 'always' | 'lookup'; onChange: (v: 'always' | 'lookup') => void }) {
  return (
    <fieldset className="grid gap-2 sm:grid-cols-2">
      <legend className="mb-1 text-xs text-muted-foreground">How agents get it</legend>
      {(['always', 'lookup'] as const).map(r => (
        <label key={r} className={`cursor-pointer rounded-lg border p-2 text-sm ${value === r ? 'border-foreground/40 bg-muted' : 'border-border'}`}>
          <input type="radio" className="sr-only" name="reach" checked={value === r} onChange={() => onChange(r)} />
          <span className="font-medium">{REACH[r].label}</span>
          <span className="block text-xs text-muted-foreground">{REACH[r].detail}</span>
        </label>
      ))}
    </fieldset>
  );
}

function AddNote({ repo, projectId }: { repo?: Repo; projectId?: string }) {
  const [kind, setKind] = useState<Note['kind']>('note');
  const [reach, setReach] = useState<'always' | 'lookup'>('always');
  const [scope, setScope] = useState<'all' | 'project' | 'repo'>(projectId ? 'project' : 'all');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const add = useSend<void>(() => [
    '/knowledge',
    'POST',
    { kind, reach, title, body, projectId: scope === 'project' ? projectId : undefined, repoId: scope === 'repo' ? repo?.id : undefined },
  ]);
  return (
    <Card className="space-y-2">
      <p className="text-sm font-medium">Add</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Segmented label="Kind" value={kind} options={[{ value: 'note', label: 'Note' }, { value: 'playbook', label: 'Playbook' }]} onChange={setKind} />
        <Segmented
          label="For"
          value={scope}
          options={[
            { value: 'all' as const, label: 'Every agent' },
            ...(projectId ? [{ value: 'project' as const, label: 'This project' }] : []),
            ...(repo ? [{ value: 'repo' as const, label: `In ${repo.name}` }] : []),
          ]}
          onChange={setScope}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        {kind === 'playbook' ? 'Steps you start with /name in a message.' : 'Something agents should know.'}{' '}
        {scope === 'all' ? 'Every agent, everywhere.' : scope === 'project' ? 'Agents working in this project.' : `Agents working in ${repo?.name}.`}
      </p>
      <Labeled label={kind === 'playbook' ? 'Name (letters, numbers, dashes)' : 'Title'}>
        <input className={field} value={title} onChange={e => setTitle(e.target.value)} data-testid="knowledge-title" />
      </Labeled>
      <Labeled label="Text">
        <textarea className={field} rows={4} value={body} onChange={e => setBody(e.target.value)} data-testid="knowledge-body" />
      </Labeled>
      {kind === 'note' && <ReachPicker value={reach} onChange={setReach} />}
      <Problem error={add.error} />
      <Button variant="primary" size="sm" data-testid="knowledge-add" onClick={() => add.mutate(undefined, { onSuccess: () => (setTitle(''), setBody('')) })}>
        Add
      </Button>
    </Card>
  );
}

/** What an agent starting here is told, by where it comes from, largest first. */
function Briefed({ briefing, principles }: { briefing?: Briefing; principles?: number }) {
  if (!briefing) return <Empty>Loading…</Empty>;
  const parts = [...briefing.parts].sort((a, b) => b.tokens - a.tokens);
  const most = Math.max(1, ...parts.map(p => p.tokens));
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Before its first word, an agent here reads about <span className="font-medium tabular-nums text-foreground">{briefing.tokens.toLocaleString()}</span> tokens
        of instructions from these places{principles ? `, after ${principles} principle${principles === 1 ? '' : 's'}, which always come first` : ''}. The
        mode it runs in adds its own.
      </p>
      <Card className="space-y-1 p-3">
        {parts.map(p => (
          <details key={p.label} className="group">
            <summary className="grid cursor-pointer list-none grid-cols-[9rem_1fr_4.5rem] items-center gap-2 rounded px-1 py-1 text-sm hover:bg-muted">
              <span className="truncate">{p.label}</span>
              <span className="h-2 rounded-full bg-[#257de0] dark:bg-[#338ced]" style={{ width: `${Math.max(2, (p.tokens / most) * 100)}%` }} />
              <span className="text-right text-xs tabular-nums text-muted-foreground">~{p.tokens.toLocaleString()}</span>
            </summary>
            <pre className="mx-1 mb-2 max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-muted p-3 text-xs">{p.text}</pre>
          </details>
        ))}
        {!parts.length && <p className="text-sm text-muted-foreground">Nothing extra: agents here start from their mode alone.</p>}
      </Card>
      <p className="text-xs text-muted-foreground">Open a row to read exactly what the agent is given. Tokens are estimated at four characters each.</p>
    </div>
  );
}

const MATCH = { words: 'by words', meaning: 'by meaning', both: 'by words and meaning' } as const;

/** Whether search by meaning is on, and how far it has got; nothing while it is off. */
function Meaning() {
  const integrations = useApi<{ id: string; active: boolean }[]>('/integrations', { interval: 30000 });
  const on = !!integrations.data?.some(i => i.id === 'knowledge-vectors' && i.active);
  const status = useApi<{ model: string; weight: number; notes: number; indexed: number; error?: string }>('/knowledge-vectors', { interval: 10000, enabled: on });
  if (!on || !status.data) {
    return (
      <p className="text-xs text-muted-foreground" data-testid="knowledge-meaning">
        Searching by words. Turn on <Link className="underline" to="/settings/integrations">Knowledge search by meaning</Link> to also find notes that say the same thing in other words.
      </p>
    );
  }
  const s = status.data;
  return (
    <p className="text-xs text-muted-foreground" data-testid="knowledge-meaning">
      Searching by words and by meaning ({s.model}, {Math.round(s.weight * 100)}% meaning). {s.indexed} of {s.notes} notes indexed.
      {s.error && <span className="text-destructive"> Last problem: {s.error}</span>}
    </p>
  );
}

function TrySearch({ scope }: { scope: string }) {
  const [q, setQ] = useState('');
  const [asked, setAsked] = useState('');
  const gaps = useApi<{ id: string; query: string; sessions: number; asked: boolean }[]>('/knowledge/gaps', { interval: 10000 });
  const hits = useApi<Hit[]>(`/knowledge/search?q=${encodeURIComponent(asked)}&${scope}`, { enabled: !!asked, interval: false });
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Agents call <code className="rounded bg-muted px-1">knowledge_search</code> when a task touches something they were not told. Ask what they would ask to see
        what they would find.
      </p>
      <form className="flex gap-2" onSubmit={e => (e.preventDefault(), setAsked(q.trim()))}>
        <input className={field} value={q} onChange={e => setQ(e.target.value)} placeholder="How do we deploy to staging?" aria-label="Question" data-testid="knowledge-query" />
        <Button size="sm" type="submit">
          <Search size={14} /> Search
        </Button>
      </form>
      <Meaning />
      {asked && hits.data?.length === 0 && <Empty>Nothing found. If agents keep asking this, write it down as a note.</Empty>}
      {hits.data?.map((h, i) => (
        <Card key={`${h.source}-${h.title}-${i}`} className="space-y-1 p-3">
          <p className="flex items-baseline justify-between gap-2 text-sm font-medium">
            {h.url ? <a className="underline" href={h.url} target="_blank" rel="noreferrer">{h.title}</a> : h.title}
            <span className="text-xs font-normal text-muted-foreground">{h.source}{h.match && h.match !== 'words' ? ` · ${MATCH[h.match]}` : ''} · {h.score.toFixed(1)}</span>
          </p>
          <p className="whitespace-pre-wrap text-xs text-muted-foreground">{h.text}</p>
        </Card>
      ))}
      {!!gaps.data?.length && (
        <section className="space-y-1 pt-2" data-testid="knowledge-gaps">
          <h2 className="text-xs text-muted-foreground">Agents searched for these and found nothing</h2>
          {gaps.data.map(g => (
            <button key={g.id} className="flex w-full items-baseline justify-between gap-2 rounded-lg px-2 py-1 text-left text-sm hover:bg-card" onClick={() => (setQ(g.query), setAsked(g.query))}>
              <span className="min-w-0 truncate">{g.query}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {g.sessions} session{g.sessions === 1 ? '' : 's'}
                {g.asked && ' · in Needs you'}
              </span>
            </button>
          ))}
        </section>
      )}
    </div>
  );
}

const TABS = { notes: 'Notes', briefing: 'What agents read', search: 'Try a search' } as const;

export function KnowledgePage() {
  const found = useApi<Listed[]>('/knowledge');
  const repos = useApi<Repo[]>('/repos', { interval: false });
  const principles = useApi<unknown[]>('/principles', { interval: false });
  const current = useCurrentRepo();
  const inProject = useInProject();
  const projectId = useProject() || undefined;
  const [repoId, setRepoId] = useState('');
  const repo = repos.data?.find(r => r.id === (repoId || current)) ?? repos.data?.[0];
  const scope = `repoId=${repo?.id ?? ''}${projectId ? `&projectId=${projectId}` : ''}`;
  const briefing = useApi<Briefing>(`/knowledge/briefing?${scope}`, { enabled: !!repo, interval: 5000 });
  const [tab, setTab] = useState<keyof typeof TABS>('notes');
  const [filter, setFilter] = useState('');
  const all = found.data ? inProject(found.data, { shared: true }) : [];
  const shown = all.filter(n => !filter || `${n.title}\n${n.body}`.toLowerCase().includes(filter.toLowerCase()));
  const named = new Map(briefing.data?.knowledge.named.map(n => [n.id, n.why]));
  const name = (id?: string) => repos.data?.find(r => r.id === id)?.name ?? 'a repository';
  const where = (n: Note) => (n.projectId ? 'This project' : n.repoId ? name(n.repoId) : 'Everywhere');
  const unused = all.filter(n => n.kind === 'note' && !(n.usage?.briefed || n.usage?.found)).length;
  const crowded = briefing.data?.knowledge.named.filter(n => n.why === 'no room').length ?? 0;
  const tip: ReactNode =
    crowded > 0
      ? `${crowded} note${crowded === 1 ? '' : 's'} did not fit and ${crowded === 1 ? 'is' : 'are'} only named. Mark long reference notes “Looked up when it matters” to make room.`
      : null;
  return (
    <Page width="3xl"
      title="Knowledge"
      actions={
        repos.data && repos.data.length > 1 ? (
          <select className={`${field} !w-auto !py-1`} aria-label="As seen from" value={repo?.id} onChange={e => setRepoId(e.target.value)}>
            {repos.data.map(r => (
              <option key={r.id} value={r.id}>As seen from {r.name}</option>
            ))}
          </select>
        ) : undefined
      }
    >
      <div className="mx-auto max-w-3xl space-y-4">
        <p className="text-sm text-muted-foreground">
          What agents know before they start, and what they can look up while they work. You write notes and playbooks here; agents never change them.
        </p>
        <Sources notes={all.filter(n => n.kind === 'note').length} playbooks={all.filter(n => n.kind === 'playbook').length} />
        <div className="flex gap-1 overflow-x-auto border-b border-border" role="tablist">
          {(Object.keys(TABS) as (keyof typeof TABS)[]).map(t => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              className={`-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-1.5 text-sm ${tab === t ? 'border-foreground font-medium' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
              onClick={() => setTab(t)}
            >
              {TABS[t]}
            </button>
          ))}
        </div>
        {tab === 'notes' && (
          <div className="space-y-3">
            {tip && <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-xs">{tip}</p>}
            {all.length > 3 && (
              <input className={field} value={filter} onChange={e => setFilter(e.target.value)} placeholder="Filter notes" aria-label="Filter notes" />
            )}
            {found.data && all.length === 0 && (
              <Empty icon={<BookMarked size={20} />}>
                Nothing yet. Write what you would tell a new colleague on day one: how to run the tests, what not to touch, who decides what.
              </Empty>
            )}
            {all.length > 0 && unused > 0 && (
              <p className="text-xs text-muted-foreground">
                {unused} note{unused === 1 ? ' has' : 's have'} not reached an agent yet.
              </p>
            )}
            {shown.map(n => (
              <NoteCard key={n.id} note={n} where={where(n)} named={named.get(n.id)} />
            ))}
            <AddNote repo={repo} projectId={projectId} />
          </div>
        )}
        {tab === 'briefing' && (repo ? <Briefed briefing={briefing.data} principles={principles.data?.length} /> : <Empty>Add a repository to see what an agent there reads.</Empty>)}
        {tab === 'search' && <TrySearch scope={scope} />}
      </div>
    </Page>
  );
}
