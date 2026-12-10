/** Watch it being tested: the session panel, and the one line other pages show for a running session. Web only. */
import type { Session } from '@goalkeeper/sdk';
import { ago, Button, Empty, field, Problem } from '@goalkeeper/sdk/ui';
import { fileUrl, useApi, useSend } from '@goalkeeper/sdk/web';
import { CircleCheck, CircleDot, CircleX, LoaderCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import type { Note, TestRun, Watch } from './api.ts';

const secs = (ms: number) => (ms < 60_000 ? `${Math.max(0, Math.round(ms / 1000))}s` : `${Math.round(ms / 60_000)} min`);
const SCREENSHOT = 'Open the screen you changed in the browser and take a screenshot, so I can see it.';

function Mark({ result }: { result: TestRun['result'] | 'running' }) {
  if (result === 'running') return <LoaderCircle size={14} className="shrink-0 animate-spin text-sky-500" aria-label="Running" />;
  if (result === 'passed') return <CircleCheck size={14} className="shrink-0 text-emerald-600" aria-label="Passed" />;
  if (result === 'failed') return <CircleX size={14} className="shrink-0 text-red-600" aria-label="Failed" />;
  return <CircleDot size={14} className="shrink-0 text-muted-foreground" aria-label="Ran; its output does not say" />;
}

/** A note box: Enter sends it to the agent. */
function Say({ sessionId, about, placeholder, done }: { sessionId: string; about?: string; placeholder: string; done?: () => void }) {
  const [text, setText] = useState('');
  const send = useSend<{ text: string; about?: string }>(body => [`/sessions/${sessionId}/tests/notes`, 'POST', body]);
  return (
    <form
      className="space-y-1"
      onSubmit={e => {
        e.preventDefault();
        if (!text.trim()) return;
        send.mutate({ text, ...(about && { about }) }, { onSuccess: () => (setText(''), done?.()) });
      }}
    >
      <div className="flex gap-2">
        <input className={field} value={text} onChange={e => setText(e.target.value)} placeholder={placeholder} aria-label={about ? `Tell the agent about ${about}` : 'Tell the agent'} autoFocus={!!about} />
        <Button type="submit" disabled={send.isPending || !text.trim()}>
          Send
        </Button>
      </div>
      <Problem error={send.error} />
    </form>
  );
}

function Run({ run, open, sessionId }: { run: TestRun; open: boolean; sessionId: string }) {
  const [shown, setShown] = useState(open);
  const [saying, setSaying] = useState(false);
  useEffect(() => setShown(open), [open]);
  return (
    <li className="space-y-1.5 py-2">
      <div className="flex items-center gap-2 text-xs">
        <Mark result={run.result} />
        <button className="min-w-0 flex-1 truncate text-left font-mono hover:underline" onClick={() => setShown(!shown)} title={run.command}>
          {run.command}
        </button>
        {run.gate && <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px]">gate: {run.gate}</span>}
        <span className="shrink-0 text-muted-foreground">{ago(run.at)}</span>
        <button className="shrink-0 text-muted-foreground underline hover:text-foreground" onClick={() => setSaying(!saying)}>
          Tell the agent
        </button>
      </div>
      {shown && run.output && <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-card p-2 font-mono text-[11px] leading-snug">{run.output}</pre>}
      {saying && <Say sessionId={sessionId} about={run.command} placeholder="What should it know about this run?" done={() => setSaying(false)} />}
    </li>
  );
}

function Gates({ gates, now }: { gates: NonNullable<Watch['gates']>; now: number }) {
  const { live, last } = gates;
  if (live)
    return (
      <p className="flex items-center gap-2 text-xs">
        <Mark result="running" />
        Gates: {live.running ? `running ${live.running} (${live.done.length + 1} of ${live.total}, ${secs(now - live.startedAt)})` : 'between gates'}
        {live.done.some(r => !r.passed) && <span className="text-red-600">· failed {live.done.filter(r => !r.passed).map(r => r.name).join(', ')}</span>}
      </p>
    );
  if (!last) return null;
  const failed = last.results.filter(r => !r.passed);
  return (
    <p className="flex items-center gap-2 text-xs">
      <Mark result={last.passed ? 'passed' : 'failed'} />
      Gates {last.passed ? `passed all ${last.results.length}` : `failed ${failed.map(r => r.name).join(', ')}`}
      {last.revisions ? ` after ${last.revisions} ${last.revisions === 1 ? 'revision' : 'revisions'}` : ''} · {ago(last.at)}
    </p>
  );
}

function Shot({ sessionId, name }: { sessionId: string; name: string }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let made: string | undefined;
    let gone = false;
    void fileUrl(`/sessions/${sessionId}/recording?name=${encodeURIComponent(name)}`).then(u => {
      made = u;
      if (gone) URL.revokeObjectURL(u);
      else setUrl(u);
    });
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [sessionId, name]);
  return url ? (
    <a href={url} target="_blank" rel="noreferrer" title={name}>
      <img src={url} alt={name} className="aspect-video w-full rounded-md border border-border object-cover object-top" />
    </a>
  ) : null;
}

/** Screenshots the agent's browser took, and a nudge when a screen changed and none was taken. */
function Screens({ session, ui }: { session: Session; ui: string[] }) {
  const shots = useApi<{ name: string; type: string; size: number }[]>(`/sessions/${session.id}/recordings`, { interval: session.status === 'working' ? 4000 : false });
  const ask = useSend<void>(() => [`/sessions/${session.id}/tests/notes`, 'POST', { text: SCREENSHOT }]);
  const images = (shots.data ?? []).filter(s => s.type.startsWith('image') && s.size > 0).slice(-3).reverse();
  if (!images.length && !ui.length) return null;
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-medium">Screens</h3>
      {images.length > 0 ? (
        <div className="grid grid-cols-3 gap-2">
          {images.map(s => (
            <Shot key={s.name} sessionId={session.id} name={s.name} />
          ))}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
          <span className="min-w-0 flex-1">
            Changes what people see ({ui.slice(0, 3).join(', ')}
            {ui.length > 3 ? ` and ${ui.length - 3} more` : ''}) and has no screenshot yet.
          </span>
          {!shots.error && (
            <Button variant="ghost" onClick={() => ask.mutate()} disabled={ask.isPending || ask.isSuccess}>
              {ask.isSuccess ? 'Asked' : 'Ask for one'}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

const HOW: Record<NonNullable<Note['how']>, string> = { step: 'read before its next step', message: 'sent as your message' };

/** Session tab: every check the agent ran, newest first, its gates, its screens, and a way to say something. */
export function Tests({ session }: { session: Session }) {
  const watch = useApi<Watch>(`/sessions/${session.id}/tests`, { interval: session.status === 'working' ? 1500 : 10_000 });
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (watch.error) return <Problem error={watch.error} />;
  if (!watch.data) return <Empty>Loading…</Empty>;
  const { tests, gates, ui, notes, working } = watch.data;
  const newest = [...tests].reverse();
  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        The checks this agent runs in its own copy, as it runs them. Write a note on any of them: {working ? 'it reads it before its next step.' : 'it goes as your message.'}
      </p>
      {gates && <Gates gates={gates} now={now} />}
      <Screens session={session} ui={ui} />
      {newest.length ? (
        <ol className="divide-y divide-border">
          {newest.map((run, i) => (
            <Run key={run.index} run={run} open={i === 0} sessionId={session.id} />
          ))}
        </ol>
      ) : (
        <Empty>{working ? 'No tests yet. Tests, type checks and lint it runs show here as each one finishes.' : 'It ran no tests, type checks or lint in this session.'}</Empty>
      )}
      {notes.length > 0 && (
        <ul className="space-y-1 text-xs">
          {notes.map(n => (
            <li key={n.id} className="flex gap-2">
              <span className="text-muted-foreground">You{n.about ? ` on ${n.about.length > 30 ? `${n.about.slice(0, 30)}…` : n.about}` : ''}:</span>
              <span className="min-w-0 flex-1">{n.text}</span>
              <span className="shrink-0 text-muted-foreground">{n.how ? HOW[n.how] : 'waiting for its next step'}</span>
            </li>
          ))}
        </ul>
      )}
      <Say sessionId={session.id} placeholder={working ? 'Tell the agent while it works…' : 'Tell the agent…'} />
    </div>
  );
}

/** One line for a running session elsewhere, such as Runs: its latest check and gate, with a link to watch. */
export function Testing({ sessionId }: { sessionId: string }) {
  const watch = useApi<Watch>(`/sessions/${sessionId}/tests`, { interval: 2000 });
  const latest = watch.data?.tests.at(-1);
  const live = watch.data?.gates?.live;
  if (!latest && !live) return null;
  return (
    <p className="flex min-w-0 items-center gap-2 text-xs">
      <Mark result={live ? 'running' : latest!.result} />
      <span className="min-w-0 flex-1 truncate">
        {live ? `Gate ${live.running || '…'} (${live.done.length + 1} of ${live.total})` : <span className="font-mono">{latest!.command}</span>}
        {latest && !live && <span className="text-muted-foreground"> · {latest.result === 'ran' ? 'ran' : latest.result}</span>}
      </span>
      <Link to={`/sessions/${sessionId}?tab=tests`} className="shrink-0 underline">
        Watch tests
      </Link>
    </p>
  );
}
