import type { Session } from '@goalkeeper/sdk';
import { Button, Card, Problem } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi, useSend } from '@goalkeeper/sdk/web';
import { useLayout } from '@goalkeeper/sdk/layout';
import { Compass, MousePointerClick, PencilLine, Play, X } from 'lucide-react';
import { Link } from 'react-router';
import { useEffect, useState } from 'react';
import { Chat } from '../sessions/Chat.tsx';
import { Composer } from '../sessions/Composer.tsx';
import { Driver } from './drive.tsx';
import { Mascot } from './Mascot.tsx';
import { Pins } from './Pins.tsx';
import type { Action, Proposal, Question } from './server.ts';

function ProposalCard({ proposal }: { proposal: Proposal }) {
  const answer = useSend<boolean>(apply => [`/helper/proposals/${proposal.id}`, 'POST', { apply }]);
  return (
    <Card className="space-y-2" >
      <p className="text-sm font-medium">{proposal.summary}</p>
      <ul className="space-y-2">
        {proposal.changes.map((change, i) => (
          <li key={i} className="text-sm">
            {change.does}
            <span className="block text-xs text-muted-foreground">{change.why}</span>
            <details className="text-xs">
              <summary className="cursor-pointer text-muted-foreground">Exactly what</summary>
              <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-background p-2">
                {change.kind === 'new-integration' ? change.server : JSON.stringify(change.kind === 'call' ? { [`${change.method} ${change.path}`]: change.body } : { ...change, does: undefined, why: undefined }, null, 2)}
              </pre>
            </details>
          </li>
        ))}
      </ul>
      {proposal.status === 'open' ? (
        <div className="flex gap-2">
          <Button size="sm" variant="primary" disabled={answer.isPending} onClick={() => answer.mutate(true)}>
            Apply
          </Button>
          <Button size="sm" variant="ghost" onClick={() => answer.mutate(false)}>
            No thanks
          </Button>
        </div>
      ) : (
        <div className="text-xs text-muted-foreground">
          {proposal.status === 'dismissed' ? 'Not applied.' : proposal.results?.map((r, i) => <p key={i}>{r}</p>)}
        </div>
      )}
      <Problem error={answer.error} />
    </Card>
  );
}

const DID = { go: Compass, point: MousePointerClick, fill: PencilLine, run: Play } as const;

/** What Keeper did in the window, so the person can follow it and go back. */
function Trail({ sessionId }: { sessionId: string }) {
  const trail = useApi<Action[]>(`/helper/trail?session=${sessionId}`, { interval: 1500 });
  if (!trail.data?.length) return null;
  return (
    <ul className="space-y-1 text-xs text-muted-foreground" aria-label="What Keeper did">
      {trail.data.slice(-6).map(action => {
        const Icon = DID[action.kind];
        return (
          <li key={action.seq} className="flex items-start gap-1.5">
            <Icon size={13} className="mt-0.5 shrink-0 text-[#1f8a6c] dark:text-[#34c29a]" />
            <span>
              {action.kind === 'go' ? (
                <>
                  Took you to <Link className="underline" to={action.path!}>{action.path}</Link>
                </>
              ) : action.kind === 'run' ? (
                `Ran ${action.command}`
              ) : action.kind === 'point' ? (
                `Showed you "${action.target}"`
              ) : (
                `Filled ${action.fields?.map(f => f.label).join(', ')}`
              )}
              {action.note && ` · ${action.note}`}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** Keeper's question as a small form; the answer goes straight back to it. */
function QuestionCard({ question }: { question: Question }) {
  const [given, setGiven] = useState<Record<string, string>>({});
  const answer = useSend<{ answers?: Record<string, string>; dismiss?: boolean }>(body => [`/helper/questions/${question.id}`, 'POST', body]);
  const open = question.status === 'open';
  const set = (id: string, value: string) => setGiven(g => ({ ...g, [id]: value }));
  const ready = question.fields.every(f => f.kind === 'text' || given[f.id]);
  return (
    <section data-testid="keeper-question" aria-label={question.title}>
    <Card className="space-y-3">
      <p className="text-sm font-medium">{question.title}</p>
      {question.fields.map(field => (
        <fieldset key={field.id} className="space-y-1.5" disabled={!open}>
          <legend className="text-sm">{field.label}</legend>
          {field.kind === 'text' ? (
            <textarea
              className="w-full rounded-lg border border-border bg-background p-2 text-sm"
              rows={2}
              aria-label={field.label}
              value={open ? (given[field.id] ?? '') : (question.answers?.[field.id] ?? '')}
              onChange={e => set(field.id, e.target.value)}
            />
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {(field.kind === 'yes-no' ? ['Yes', 'No'] : field.options ?? []).map(option => {
                const chosen = (open ? given[field.id] : question.answers?.[field.id]) === option;
                return (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={chosen}
                    onClick={() => set(field.id, option)}
                    className={`rounded-full border px-3 py-1 text-sm transition-colors ${chosen ? 'border-[#1f8a6c] bg-[#34c29a]/15 text-foreground' : 'border-border text-muted-foreground hover:bg-card'} disabled:opacity-70`}
                  >
                    {option}
                  </button>
                );
              })}
            </div>
          )}
        </fieldset>
      ))}
      {open ? (
        <div className="flex gap-2">
          <Button size="sm" variant="primary" disabled={!ready || answer.isPending} onClick={() => answer.mutate({ answers: given })}>
            Answer
          </Button>
          <Button size="sm" variant="ghost" onClick={() => answer.mutate({ dismiss: true })}>
            Not now
          </Button>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">{question.status === 'answered' ? 'Answered.' : question.status === 'dismissed' ? 'Not answered.' : 'You wrote instead.'}</p>
      )}
      <Problem error={answer.error} />
    </Card>
    </section>
  );
}

function Questions({ sessionId }: { sessionId: string }) {
  const questions = useApi<Question[]>(`/helper/questions?session=${sessionId}`, { interval: 1000 });
  return (
    <>
      {questions.data?.map(q => (
        <QuestionCard key={q.id} question={q} />
      ))}
    </>
  );
}

function Proposals({ sessionId }: { sessionId: string }) {
  const proposals = useApi<Proposal[]>(`/helper/proposals?session=${sessionId}`, { interval: 1000 });
  return (
    <>
      <Trail sessionId={sessionId} />
      <Questions sessionId={sessionId} />
      {proposals.data?.map(p => (
        <ProposalCard key={p.id} proposal={p} />
      ))}
    </>
  );
}

function Helper() {
  const { helper: side } = useLayout();
  const [open, setOpen] = useState(false);
  const current = useApi<{ sessionId: string | null }>('/helper', { interval: open ? 2000 : 6000 });
  const sessionId = current.data?.sessionId ?? '';
  const session = useApi<Session>(`/sessions/${sessionId}`, { enabled: !!sessionId, interval: 2000 });
  const waiting = useApi<Proposal[]>(`/helper/proposals?session=${sessionId}`, { enabled: !!sessionId });
  const asking = useApi<Question[]>(`/helper/questions?session=${sessionId}`, { enabled: !!sessionId });
  const send = useSend<string>(text => ['/helper/messages', 'POST', { text }]);
  const reset = useSend<void>(() => ['/helper/reset']);
  // From the palette, a key or anywhere: open Keeper, and say something to it if there is text.
  useEffect(() => {
    const onAsk = (e: Event) => {
      setOpen(true);
      const text = (e as CustomEvent<{ text?: string } | undefined>).detail?.text;
      if (text) send.mutate(text);
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setOpen(o => !o);
      }
    };
    window.addEventListener('goalkeeper:keeper', onAsk);
    window.addEventListener('keydown', onKey);
    return () => (window.removeEventListener('goalkeeper:keeper', onAsk), window.removeEventListener('keydown', onKey));
  }, [send.mutate]);
  // Tells bars along the bottom right to leave the mascot its corner.
  useEffect(() => {
    const root = document.documentElement.style;
    if (side === 'right') root.setProperty('--corner-space', '4.5rem');
    if (side !== 'hidden') root.setProperty('--corner-bottom', '5.5rem');
    return () => void (root.removeProperty('--corner-space'), root.removeProperty('--corner-bottom'));
  }, [side]);
  const working = session.data?.status === 'working';
  // Keeper keeps its hands in the window even when its corner is hidden.
  if (side === 'hidden') return <Driver working={working} />;
  const corner = side === 'left' ? 'left-3' : 'right-3';
  const mood = waiting.data?.some(p => p.status === 'open') || asking.data?.some(q => q.status === 'open') ? 'waiting' : session.data?.status === 'working' ? 'thinking' : 'idle';

  if (!open) {
    return (
      <>
      <Driver working={working} />
      <button data-keeper className={`fixed bottom-3 z-40 ${corner} rounded-full drop-shadow-md`} onClick={() => setOpen(true)} aria-label="Ask Keeper" title={`Ask Keeper (${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘J' : 'Ctrl J'})`} data-testid="helper-open">
        <Mascot mood={mood} />
      </button>
      </>
    );
  }
  return (
    <>
    <Driver working={working} />
    <section
      data-keeper
      aria-label="Keeper"
      className={`fixed bottom-3 z-40 ${corner} flex h-[min(36rem,calc(100%-1.5rem))] w-[min(26rem,calc(100%-1.5rem))] flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-xl`}
    >
      <header className="flex items-center gap-2 border-b border-border px-3 py-1">
        <Mascot mood={mood} size={32} />
        <h2 className="flex-1 text-sm font-medium">Keeper</h2>
        {sessionId && (
          <Button size="sm" variant="ghost" onClick={() => reset.mutate()}>
            New chat
          </Button>
        )}
        <button className="grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-card" onClick={() => setOpen(false)} aria-label="Close Keeper">
          <X size={16} />
        </button>
      </header>
      {sessionId ? (
        <Chat key={sessionId} sessionId={sessionId} placeholder="Ask Keeper" />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col justify-end gap-3 p-3">
          <div className="space-y-2 text-sm text-muted-foreground">
            <p>Hello. Tell me where you want to go or what to set up, and I will take you there. I show every change before it happens.</p>
            {['Show me what needs me', 'Build a workflow that runs our tests every night', 'Make a calmer dark theme', 'Where do I add a model key?'].map(idea => (
              <Button key={idea} size="sm" onClick={() => send.mutate(idea)}>
                {idea}
              </Button>
            ))}
          </div>
          <Composer placeholder="Ask Keeper" error={send.error} onSend={(text, _mode, done) => send.mutate(text, { onSuccess: done })} />
        </div>
      )}
    </section>
    </>
  );
}

export default defineWebIntegration({
  commands: [{ id: 'keeper.ask', label: 'Ask Keeper', keywords: ['help', 'helper', 'how'], agent: false, run: () => void window.dispatchEvent(new CustomEvent('goalkeeper:keeper')) }],
  overlays: [
    { id: 'helper', Component: Helper },
    { id: 'helper-pins', Component: Pins },
  ],
  chatBlocks: [{ id: 'helper', Component: Proposals }],
});
