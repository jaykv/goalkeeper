import { Button, Card, Empty, field, Page, Problem, ago } from '@goalkeeper/sdk/ui';
import { useApi, useSend } from '@goalkeeper/sdk/web';
import { Moon, Pin } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useCurrentRepo } from '../repos/ui.tsx';
import type { Repo } from '../repos/api.ts';
import type { Dream, Memory, Settings, Skill } from './types.ts';

interface All {
  dreams: Dream[];
  memories: Memory[];
  skills: Skill[];
  settings: Settings;
}

const SOURCE = { person: 'a person said so', observed: 'seen in the record', claimed: 'an agent claims it' };
const WHY = { compaction: 'on compaction', sessions: 'after new sessions', asked: 'asked for' };

function Journal({ dreams }: { dreams: Dream[] }) {
  if (!dreams.length) return <Empty>No dreams yet. Do some work, then press Dream now.</Empty>;
  return (
    <>
      {dreams.map(d => (
        <Card key={d.id} className="space-y-2">
          <p className="text-xs text-muted-foreground">
            {d.status === 'dreaming' ? 'Dreaming now' : ago(d.at)} · {WHY[d.trigger]} · {Object.keys(d.covers).length} {Object.keys(d.covers).length === 1 ? 'session' : 'sessions'} ·{' '}
            <Link className="underline" to={`/sessions/${d.sessionId}`}>The dream itself</Link>
            {d.status === 'failed' && ' · failed'}
          </p>
          {d.journal && <p className="whitespace-pre-wrap text-sm">{d.journal}</p>}
          {d.insights.map(i => (
            <div key={i.title} className="rounded-lg bg-muted p-3">
              <p className="text-sm font-medium">{i.title}</p>
              <p className="text-sm text-muted-foreground">{i.detail}</p>
            </div>
          ))}
          {d.changes.length > 0 && (
            <ul className="list-disc pl-5 text-sm">
              {d.changes.map(c => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          )}
          {d.rejected.length > 0 && (
            <details className="text-xs text-muted-foreground">
              <summary>{d.rejected.length} thrown away</summary>
              {d.rejected.map(r => (
                <p key={r}>{r}</p>
              ))}
            </details>
          )}
        </Card>
      ))}
    </>
  );
}

function Note({ memory, repo }: { memory: Memory; repo?: string }) {
  const [text, setText] = useState<string>();
  const change = useSend<object>(body => [`/dreams/memory/${memory.id}`, 'POST', body]);
  return (
    <Card className="space-y-1">
      {text === undefined ? (
        <p className="text-sm">{memory.text}</p>
      ) : (
        <textarea className={field} rows={3} aria-label="Note" value={text} onChange={e => setText(e.target.value)} />
      )}
      <p className="text-xs text-muted-foreground">
        {memory.topic} · {repo ?? 'everywhere'} · {memory.locked ? 'yours' : SOURCE[memory.source]}
        {memory.source === 'claimed' && !memory.pinned && ' · not yet given to agents'}
      </p>
      {memory.evidence[0] && (
        <p className="truncate text-xs text-muted-foreground">
          “{memory.evidence[0].quote}” <Link className="underline" to={`/sessions/${memory.evidence[0].sessionId}`}>Session</Link>
        </p>
      )}
      <div className="flex gap-1">
        {text === undefined ? (
          <Button size="sm" variant="ghost" onClick={() => setText(memory.text)}>Edit</Button>
        ) : (
          <Button size="sm" onClick={() => change.mutate({ text }, { onSuccess: () => setText(undefined) })}>Save</Button>
        )}
        <Button size="sm" variant="ghost" aria-pressed={!!memory.pinned} onClick={() => change.mutate({ pinned: !memory.pinned })}>
          <Pin size={13} /> {memory.pinned ? 'Unpin' : 'Pin'}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => change.mutate({ forget: true })}>Forget</Button>
      </div>
      <Problem error={change.error} />
    </Card>
  );
}

export function DreamsPage() {
  const all = useApi<All>('/dreams', { interval: 3000 });
  const repos = useApi<Repo[]>('/repos');
  const current = useCurrentRepo();
  const repoId = repos.data?.find(r => r.id === current)?.id ?? repos.data?.[0]?.id;
  const [tab, setTab] = useState<'journal' | 'memory' | 'skills'>('journal');
  const [text, setText] = useState('');
  const dream = useSend<void>(() => ['/dreams', 'POST', { repoId }]);
  const add = useSend<void>(() => ['/dreams/memory', 'POST', { text, repoId }]);
  const settings = useSend<Partial<Settings>>(body => ['/dreams/settings', 'POST', body]);
  const memories = all.data?.memories.filter(m => m.status === 'active') ?? [];
  const name = (id: string) => repos.data?.find(r => r.id === id)?.name;
  return (
    <Page width="2xl"
      title="Dreams"
      actions={
        <Button size="sm" disabled={!repoId || dream.isPending} onClick={() => dream.mutate(undefined)}>
          Dream now
        </Button>
      }
    >
      <div className="mx-auto max-w-2xl space-y-3">
        <p className="text-sm text-muted-foreground">
          While nobody is working, an agent reads back over recent sessions in this repository and writes down what it learned: a
          journal entry, checked memory notes your agents start from, and skills it proposes.
        </p>
        <Problem error={dream.error} />
        <div className="flex gap-1" role="tablist">
          {(['journal', 'memory', 'skills'] as const).map(t => (
            <button key={t} role="tab" aria-selected={tab === t} className={`rounded-md px-2 py-1 text-sm capitalize ${tab === t ? 'bg-muted' : 'text-muted-foreground'}`} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
        </div>
        {tab === 'journal' && <Journal dreams={all.data?.dreams ?? []} />}
        {tab === 'memory' && (
          <>
            {memories.map(m => (
              <Note key={m.id} memory={m} repo={name(m.scope)} />
            ))}
            <form className="flex gap-2" onSubmit={e => (e.preventDefault(), text.trim() && add.mutate(undefined, { onSuccess: () => setText('') }))}>
              <input className={field} value={text} onChange={e => setText(e.target.value)} placeholder="Tell agents something to remember" aria-label="New note" data-testid="new-note" />
              <Button variant="primary" size="sm" type="submit" data-testid="add-note">Remember</Button>
            </form>
            <Problem error={add.error} />
          </>
        )}
        {tab === 'skills' && (
          <>
            {!all.data?.skills.length && <Empty>No skills proposed yet. A proposal waits in Needs you until you adopt it.</Empty>}
            {all.data?.skills.map(s => (
              <Card key={s.id}>
                <p className="text-sm font-medium">!{s.name} · {s.status}</p>
                <p className="text-xs text-muted-foreground">{s.description}</p>
                <pre className="mt-2 whitespace-pre-wrap text-xs">{s.body}</pre>
              </Card>
            ))}
          </>
        )}
        {all.data && (
          <Card className="space-y-2 text-sm">
            <p className="text-muted-foreground">A dream is an agent session, so it costs what one costs.</p>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={all.data.settings.onCompaction} onChange={e => settings.mutate({ onCompaction: e.target.checked })} />
              Dream when a session’s context is compacted
            </label>
            <label className="flex items-center gap-2">
              Dream after
              <input className={`${field} !w-20`} type="number" min={0} max={100} value={all.data.settings.everySessions} onChange={e => settings.mutate({ everySessions: Number(e.target.value) })} />
              sessions with something new (0: never)
            </label>
            <Problem error={settings.error} />
          </Card>
        )}
      </div>
    </Page>
  );
}
