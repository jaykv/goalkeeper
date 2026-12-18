import { RuleOutcome } from '../outcomes/ui.tsx';
import { ago, Button, Card, Empty, field, Labeled, Page, Problem } from '@goalkeeper/sdk/ui';
import { useApi, useSend } from '@goalkeeper/sdk/web';
import { Fingerprint, GitFork } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { AskLevel, Fork, Taste } from './forks.ts';

interface Shown {
  asks: AskLevel;
  tastes: (Taste & { leansAwayText?: string })[];
  forks: (Fork & { sessionTitle?: string; picked: string })[];
  fingerprint: { asked: number; open: number; answered: number; passed: number; differed: number; kept: number; share: number | null };
  defaults: { id: string; text: string }[];
}

const LEVELS: { id: AskLevel; label: string; detail: string }[] = [
  { id: 'often', label: 'Often', detail: 'Any choice a thoughtful colleague would mention, naming and UX details too.' },
  { id: 'sometimes', label: 'When it matters', detail: 'Trade-offs that would be costly to undo: data, interfaces, libraries, what users see.' },
  { id: 'rarely', label: 'Rarely', detail: 'Only hard-to-undo choices with close trade-offs. Otherwise they decide and tell you.' },
];

const pct = (share: number | null) => (share === null ? '–' : `${Math.round(share * 100)}%`);

export function TastePage() {
  const found = useApi<Shown>('/taste');
  const data = found.data;
  const setAsks = useSend<AskLevel>(asks => ['/taste/settings', 'POST', { asks }]);
  return (
    <Page width="3xl" title="Your taste">
      <div className="mx-auto max-w-3xl space-y-4">
        <p className="text-sm text-muted-foreground">
          What only you add. Agents ask at forks where your judgment changes the result; what you keep here is told to every agent working for you. It wins over the organization’s default
          principles and this codebase’s conventions, never over a <Link className="underline underline-offset-2" to="/principles">locked one</Link>.
        </p>
        {data && <Numbers data={data} />}
        <Card className="space-y-2">
          <h2 className="text-sm font-medium">How often agents stop to ask</h2>
          <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="How often agents stop to ask">
            {LEVELS.map(l => (
              <button
                key={l.id}
                role="radio"
                aria-checked={data?.asks === l.id}
                className={`rounded-lg border px-3 py-2 text-left transition-colors ${data?.asks === l.id ? 'border-foreground/40 bg-muted' : 'border-border hover:bg-muted/50'}`}
                onClick={() => setAsks.mutate(l.id)}
                data-testid={`asks-${l.id}`}
              >
                <span className="block text-sm">{l.label}</span>
                <span className="block text-xs text-muted-foreground">{l.detail}</span>
              </button>
            ))}
          </div>
          <Problem error={setAsks.error} />
        </Card>
        {data && <Tastes data={data} />}
        {data && <Forks data={data} />}
      </div>
    </Page>
  );
}

function Numbers({ data }: { data: Shown }) {
  const f = data.fingerprint;
  const recent = data.forks.filter(k => k.answer && !k.answer.passed).slice(0, 24).reverse();
  // Four zeros say nothing: until the first fork, say what will show here and when.
  if (!f.answered && !f.open) {
    return (
      <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground" data-testid="taste-numbers">
        No forks yet. When an agent reaches a choice where your judgment changes the result, it asks you in Needs you. Your answers, and how often you
        choose differently from the agent, show here.
      </p>
    );
  }
  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-4" data-testid="taste-numbers">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Forks you answered" value={String(f.answered)} />
        <Stat label="You chose differently from the agent" value={pct(f.share)} note={f.answered ? `${f.differed} of ${f.answered}` : 'nothing yet'} strong />
        <Stat label="Kept as your taste" value={String(f.kept)} note="so they stop asking" />
        <Stat label="Waiting on you" value={String(f.open)} to={f.open ? '/needs-you' : undefined} />
      </div>
      {recent.length > 0 && (
        <div className="space-y-1">
          <div className="flex flex-wrap gap-1" role="img" aria-label={`Last ${recent.length} answers: ${recent.filter(k => k.answer!.differed).length} differed from the agent’s lean`}>
            {recent.map(k => (
              <span
                key={k.id}
                title={`${k.question}: ${k.answer!.differed ? 'you chose differently' : 'you agreed'}`}
                className={`size-3 rounded-full border-2 border-[#257de0] dark:border-[#338ced] ${k.answer!.differed ? 'bg-[#257de0] dark:bg-[#338ced]' : 'bg-transparent'}`}
              />
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            Your last answers, oldest first. Filled: you chose something other than the agent’s lean, the part of the work that is yours. Hollow: you agreed; a kind of question you always agree on is worth keeping as taste.
          </p>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, note, to, strong }: { label: string; value: string; note?: string; to?: string; strong?: boolean }) {
  const body = (
    <>
      <span className={`block text-2xl font-semibold tabular-nums ${strong ? 'text-[#257de0] dark:text-[#338ced]' : ''}`}>{value}</span>
      <span className="block text-xs text-muted-foreground">{label}</span>
      {note && <span className="block text-xs text-muted-foreground">{note}</span>}
    </>
  );
  return to ? (
    <Link to={to} className="rounded-lg p-1 hover:bg-muted/50">
      {body}
    </Link>
  ) : (
    <div className="p-1">{body}</div>
  );
}

function Tastes({ data }: { data: Shown }) {
  const [text, setText] = useState('');
  const [away, setAway] = useState('');
  const add = useSend<void>(() => ['/taste', 'POST', { text, leansAway: away || undefined }]);
  const remove = useSend<string>(id => [`/taste/${id}`, 'DELETE']);
  return (
    <section className="space-y-2" aria-labelledby="taste-list">
      <h2 id="taste-list" className="text-sm font-medium">
        What you like
      </h2>
      {data.tastes.length === 0 && (
        <Empty icon={<Fingerprint size={20} />}>Nothing yet. Write a leaning of your own, or keep an answer from a fork below.</Empty>
      )}
      {data.tastes.map(t => (
        <Card key={t.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-3">
          <div className="min-w-0 flex-1 basis-0">
            <p className="text-sm">{t.text}</p>
            <p className="text-xs text-muted-foreground">
              {t.leansAwayText ? `Leans away from the default “${t.leansAwayText}”` : t.fromFork ? 'From a fork you answered' : 'In your words'} · {ago(t.createdAt)}
            </p>
          </div>
          <Button size="sm" variant="ghost" onClick={() => remove.mutate(t.id)}>
            Delete
          </Button>
          <RuleOutcome kind="taste" id={t.id} />
        </Card>
      ))}
      <Card className="space-y-2">
        <Labeled label="A leaning of your own">
          <textarea className={field} rows={2} placeholder="Small pure functions over classes; name things for what they mean to the person using it" value={text} onChange={e => setText(e.target.value)} data-testid="taste-text" />
        </Labeled>
        {data.defaults.length > 0 && (
          <Labeled label="Leans away from an organization default (optional)">
            <select className={field} value={away} onChange={e => setAway(e.target.value)}>
              <option value="">None</option>
              {data.defaults.map(p => (
                <option key={p.id} value={p.id}>
                  {p.text}
                </option>
              ))}
            </select>
          </Labeled>
        )}
        <Problem error={add.error ?? remove.error} />
        <Button variant="primary" size="sm" disabled={!text.trim() || add.isPending} onClick={() => add.mutate(undefined, { onSuccess: () => (setText(''), setAway('')) })} data-testid="taste-add">
          Keep
        </Button>
      </Card>
    </section>
  );
}

function Forks({ data }: { data: Shown }) {
  return (
    <section className="space-y-2" aria-labelledby="fork-list">
      <h2 id="fork-list" className="text-sm font-medium">
        Forks
      </h2>
      {data.forks.length === 0 && (
        <Empty icon={<GitFork size={20} />}>No forks yet. When an agent reaches a choice where you would want a say, it asks in Needs you and keeps working on the rest.</Empty>
      )}
      {data.forks.map(f => (
        <ForkCard key={f.id} fork={f} />
      ))}
    </section>
  );
}

function ForkCard({ fork }: { fork: Shown['forks'][number] }) {
  const [keeping, setKeeping] = useState(false);
  const [text, setText] = useState(`${fork.question.replace(/\?$/, '')}: ${fork.picked}`);
  const keep = useSend<void>(() => ['/taste', 'POST', { text, fromFork: fork.id }]);
  const a = fork.answer;
  return (
    <div className="space-y-2 rounded-xl border border-border bg-card p-4 py-3" data-testid="fork">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-medium">{fork.question}</p>
        <span className="text-xs text-muted-foreground">
          {fork.sessionTitle ? (
            <Link className="underline underline-offset-2" to={`/sessions/${fork.sessionId}`}>
              {fork.sessionTitle}
            </Link>
          ) : (
            'A past session'
          )}{' '}
          · {ago(fork.createdAt)}
        </span>
      </div>
      <ul className="space-y-1 text-sm">
        {fork.options.map(o => {
          const picked = a?.optionId === o.id || (a?.passed && o.id === fork.lean);
          return (
            <li key={o.id} className={`flex flex-wrap items-baseline gap-x-2 rounded-lg border px-3 py-1.5 ${picked ? 'border-[#257de0] dark:border-[#338ced]' : 'border-border'}`}>
              <span>{o.label}</span>
              {o.tradeoff && <span className="text-xs text-muted-foreground">{o.tradeoff}</span>}
              <span className="ml-auto flex gap-1 text-xs">
                {o.id === fork.lean && <span className="rounded-full bg-muted px-2">agent’s lean</span>}
                {picked && <span className="rounded-full bg-[#257de0] px-2 text-white dark:bg-[#338ced]">{a?.passed ? 'left to the agent' : 'your pick'}</span>}
              </span>
            </li>
          );
        })}
        {a?.words && <li className="rounded-lg border border-[#257de0] px-3 py-1.5 dark:border-[#338ced]">In your words: {a.words}</li>}
      </ul>
      <div className="flex flex-wrap items-center justify-end gap-2 text-xs text-muted-foreground">
        {!a && (
          <Link className="mr-auto underline underline-offset-2" to="/needs-you">
            Waiting on you in Needs you
          </Link>
        )}
        {a && !a.passed && <span className="mr-auto">{a.differed ? 'You chose differently from the agent' : 'You agreed with the agent'}</span>}
        {a && fork.tasteId && <span>Kept as your taste</span>}
        {a && !fork.tasteId && !keeping && (
          <Button size="sm" variant="ghost" onClick={() => setKeeping(true)} data-testid="fork-keep">
            <Fingerprint size={14} /> Keep as my taste
          </Button>
        )}
      </div>
      {keeping && !fork.tasteId && (
        <div className="space-y-2">
          <Labeled label="As your agents will read it; say it the way you mean it">
            <textarea className={field} rows={2} value={text} onChange={e => setText(e.target.value)} data-testid="fork-keep-text" />
          </Labeled>
          <Problem error={keep.error} />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setKeeping(false)}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" disabled={!text.trim() || keep.isPending} onClick={() => keep.mutate(undefined, { onSuccess: () => setKeeping(false) })} data-testid="fork-keep-save">
              Keep
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
