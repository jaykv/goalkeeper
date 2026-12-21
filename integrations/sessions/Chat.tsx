import { AskFirst, Button, Empty, Markdown } from '@goalkeeper/sdk/ui';
import type { Session, SessionEvent } from '@goalkeeper/sdk';
import { useApi, useSend, useSlots } from '@goalkeeper/sdk/web';
import { ArrowDown, Check, Circle, CircleCheck, Lightbulb, ListChecks, ChevronRight, Copy, FileText, Globe, LoaderCircle, Pencil, RotateCcw, Search, SquareTerminal, Users, Wrench } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Composer } from './Composer.tsx';

export type SessionDetail = Session & { events: SessionEvent[]; partial: string; queued?: { id: string; text: string; at: number }[] };

/** A Bot ends its turn with a plan for the machine; what it did with it shows beside the chat. */
const PLAN_KEYS = ['report', 'delegate', 'decisions', 'notes', 'insights', 'journal'];
function splitPlan(text: string): { said: string; plan?: { report?: string; decisions?: unknown[] } } {
  const m = text.match(/```json\s*(\{[\s\S]*\})\s*```\s*$/);
  if (!m) return { said: text };
  try {
    const plan = JSON.parse(m[1]!);
    if (!plan || typeof plan !== 'object' || !Object.keys(plan).some(k => PLAN_KEYS.includes(k))) return { said: text };
    return { said: text.slice(0, m.index).trim(), plan };
  } catch {
    return { said: text };
  }
}

/** The plan's words for a person: what of it went to Needs you, instead of the raw JSON. */
function PlanNote({ plan }: { plan: { report?: string; decisions?: unknown[] } }) {
  const asks = Array.isArray(plan.decisions) ? plan.decisions.length : 0;
  if (!plan.report && !asks) return null;
  const parts = [plan.report ? 'its report' : '', asks ? `${asks} ${asks === 1 ? 'question' : 'questions'}` : ''].filter(Boolean).join(' and ');
  return (
    <p className="text-xs text-muted-foreground">
      Sent {parts} to <Link to="/needs-you" className="underline underline-offset-2">Needs you</Link>.
    </p>
  );
}

/** A long message (a pasted log, a diff it was handed) shows its start; the rest is one press away. */
/** A file named with @ reads as the file it is. */
const Named = ({ text }: { text: string }) => (
  <>
    {text.split(/((?:^|(?<=\s))@[\w./-]+)/).map((part, i) =>
      i % 2 ? (
        <span key={i} className="rounded bg-background/70 px-1 py-px font-mono text-[0.85em]" title={part.slice(1)}>
          {part.slice(1).split('/').pop()}
        </span>
      ) : (
        part
      ),
    )}
  </>
);

function Folded({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  const lines = text.split('\n');
  if (all || lines.length <= 12) return <Named text={text} />;
  return (
    <>
      <Named text={lines.slice(0, 6).join('\n')} />
      {'\n'}
      <button className="mt-1 text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={() => setAll(true)}>
        Show all {lines.length} lines
      </button>
    </>
  );
}

/** Copies a reply as written (its Markdown), shown under the pointer so the chat stays quiet. */
function CopyText({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="flex h-6 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
      aria-label="Copy reply"
      onClick={() =>
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        })
      }
    >
      {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

function Event({ event, onRestore, onEdit, onRetry, latestPlan }: { event: SessionEvent; onRestore?: () => void; onEdit?: (text: string) => void; onRetry?: () => void; latestPlan?: boolean }) {
  const [editing, setEditing] = useState<string | null>(null);
  if (event.type === 'user' && editing !== null && onEdit) {
    const save = () => editing.trim() && editing.trim() !== event.text && (onEdit(editing.trim()), setEditing(null));
    return (
      <div className="ml-auto w-full max-w-[85%] space-y-2 rounded-2xl border border-border bg-card p-3">
        <textarea
          autoFocus
          aria-label="Edit your message"
          className="w-full resize-none bg-transparent text-sm outline-none"
          rows={Math.min(8, editing.split('\n').length + 1)}
          value={editing}
          onChange={e => setEditing(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), save());
            else if (e.key === 'Escape') (e.preventDefault(), setEditing(null));
          }}
        />
        <div className="flex items-center justify-end gap-2">
          <span className="mr-auto text-xs text-muted-foreground">Files go back to before this message, then it is sent again.</span>
          <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
          <Button size="sm" variant="primary" disabled={!editing.trim() || editing.trim() === event.text} onClick={save}>Send</Button>
        </div>
      </div>
    );
  }
  if (event.type === 'user') {
    return (
      <div className="group ml-auto flex max-w-[85%] items-center gap-2">
        {onEdit && (
          <button
            className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground opacity-0 hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
            aria-label="Edit and send again"
            title="Edit and send again"
            onClick={() => setEditing(event.text)}
          >
            <Pencil size={13} />
          </button>
        )}
        {onRestore && (
          <AskFirst
            size="sm"
            variant="ghost"
            className="shrink-0 text-muted-foreground opacity-0 focus:opacity-100 group-hover:opacity-100"
            aria-label="Restore files to before this message"
            title="Restore files to before this message"
            ask="Put the files back to before this message? Later changes are discarded."
            yes="Restore"
            onYes={onRestore}
          >
            <RotateCcw size={14} />
          </AskFirst>
        )}
        <div className="whitespace-pre-wrap rounded-2xl bg-muted px-4 py-2.5 text-sm" data-testid="user-message">
          <Folded text={event.text} />
        </div>
      </div>
    );
  }
  if (event.type === 'text') {
    const { said, plan } = splitPlan(event.text);
    return (
      <div className="group space-y-1 text-sm">
        {said && <Markdown>{said}</Markdown>}
        {plan && <PlanNote plan={plan} />}
        {said && <CopyText text={said} />}
      </div>
    );
  }
  if (event.type === 'error')
    return onRetry ? (
      // The run ended on it: say so, and offer the same message again rather than making you retype it.
      <div className="flex items-start gap-3 rounded-xl border border-red-300/70 bg-red-500/5 px-3 py-2.5 text-sm dark:border-red-900" role="alert">
        <p className="min-w-0 flex-1 text-red-800 dark:text-red-300">
          <span className="font-medium">{event.text === 'Stopped' ? 'Stopped.' : 'It stopped with an error.'}</span>
          {event.text !== 'Stopped' && <span className="block break-words text-xs">{event.text}</span>}
        </p>
        <Button size="sm" variant="default" onClick={onRetry}>
          <RotateCcw size={13} /> Try again
        </Button>
      </div>
    ) : (
      <p className="text-sm text-red-700 dark:text-red-400">{event.text}</p>
    );
  if (event.type === 'thought')
    // Folded to its first line: there to check why it did something, not to read along.
    return (
      <details className="group/step text-sm">
        <summary className="flex list-none items-center gap-2 rounded-md py-0.5 text-muted-foreground hover:bg-card [&::-webkit-details-marker]:hidden">
          <Lightbulb size={13} className="shrink-0" aria-hidden />
          <span className="shrink-0">Thought</span>
          <span className="min-w-0 truncate text-xs italic group-open/step:invisible">{event.text.split('\n')[0]}</span>
          <ChevronRight size={13} className="ml-auto shrink-0 transition-transform group-open/step:rotate-90" aria-hidden />
        </summary>
        <div className="mt-1 border-l-2 border-border pl-3 text-muted-foreground">
          <Markdown>{event.text}</Markdown>
        </div>
      </details>
    );
  if (event.verb === 'Planned' && event.output) {
    // Its plan as a checklist. Only the newest stays open; earlier versions fold to their count.
    const items = event.output.split('\n').map(line => ({ mark: line[0], text: line.slice(2) }));
    return (
      <details open={latestPlan} className="group/step text-sm">
        <summary className="flex list-none items-center gap-2 rounded-md py-0.5 hover:bg-card [&::-webkit-details-marker]:hidden">
          <ListChecks size={13} className="shrink-0 text-muted-foreground" aria-hidden />
          <span className="shrink-0 text-muted-foreground">Plan</span>
          <span className="text-xs text-muted-foreground">{event.target}</span>
          <ChevronRight size={13} className="ml-auto shrink-0 text-muted-foreground transition-transform group-open/step:rotate-90" aria-hidden />
        </summary>
        <ul className="mt-1 space-y-0.5 pl-1">
          {items.map((item, i) => (
            <li key={i} className={`flex items-start gap-2 ${item.mark === '✓' ? 'text-muted-foreground line-through decoration-muted-foreground/40' : item.mark === '→' ? 'font-medium' : ''}`}>
              {item.mark === '✓' ? (
                <CircleCheck size={13} className="mt-[3px] shrink-0 text-green-700 dark:text-green-400" aria-label="Done" />
              ) : item.mark === '→' ? (
                <LoaderCircle size={13} className="mt-[3px] shrink-0 text-blue-600" aria-label="Doing now" />
              ) : (
                <Circle size={13} className="mt-[3px] shrink-0 text-muted-foreground" aria-label="Not started" />
              )}
              <span className="min-w-0">{item.text}</span>
            </li>
          ))}
        </ul>
      </details>
    );
  }
  const Icon = stepIcon(event.verb);
  const label = (
    <>
      <Icon size={13} className="shrink-0 text-muted-foreground" aria-hidden />
      <span className="shrink-0 text-muted-foreground">{event.verb}</span>
      <span className="min-w-0 truncate font-mono text-xs">{event.target}</span>
    </>
  );
  if (!event.output) return <div className="flex items-center gap-2 py-0.5 text-sm">{label}</div>;
  return (
    <details className="group/step text-sm">
      <summary className="flex list-none items-center gap-2 rounded-md py-0.5 hover:bg-card [&::-webkit-details-marker]:hidden">
        {label}
        <ChevronRight size={13} className="ml-auto shrink-0 text-muted-foreground transition-transform group-open/step:rotate-90" aria-hidden />
      </summary>
      {/^[-+] /.test(event.output) && event.output.split('\n').every(l => /^[-+] /.test(l)) ? (
        // What an edit changed: removed lines tinted red, added green.
        <pre className="mt-1 max-h-60 overflow-auto rounded-lg bg-card py-2 text-xs">
          {event.output.split('\n').map((line, i) => (
            <span key={i} className={`block px-2 ${line[0] === '+' ? 'bg-green-500/10 text-green-900 dark:text-green-300' : 'bg-red-500/10 text-red-900 dark:text-red-300'}`}>
              {line}
            </span>
          ))}
        </pre>
      ) : (
        <pre className="mt-1 max-h-60 overflow-auto rounded-lg bg-card p-2 text-xs">{event.output}</pre>
      )}
    </details>
  );
}

/** A glance at the kind of step, from the verb the runner reported. */
function stepIcon(verb: string) {
  const v = verb.toLowerCase();
  if (/^(ran|run|exec|bash|shell)/.test(v)) return SquareTerminal;
  if (/^(wrote|write|edit|creat|chang|updat|delet|mov)/.test(v)) return Pencil;
  if (/^(read|open|view|list)/.test(v)) return FileText;
  if (/^searched the web/.test(v)) return Globe;
  if (/^(search|grep|find|glob)/.test(v)) return Search;
  if (/^(fetch|brows|visit|navigat|request)/.test(v)) return Globe;
  if (/^delegat/.test(v)) return Users;
  return Wrench;
}

/** Runs of steps sit together on one line down the side, so the words stand out from the work. */
function groupSteps(events: SessionEvent[]) {
  const groups: { start: number; events: SessionEvent[] }[] = [];
  events.forEach((event, i) => {
    const last = groups.at(-1);
    if (event.type === 'step' && last?.events[0]?.type === 'step') last.events.push(event);
    else groups.push({ start: i, events: [event] });
  });
  return groups;
}

const elapsed = (since: number) => {
  const seconds = Math.max(0, Math.round((Date.now() - since) / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
};

export function Chat({ sessionId, placeholder }: { sessionId: string; placeholder: string }) {
  const { chatBlocks } = useSlots();
  const session = useApi<SessionDetail>(`/sessions/${sessionId}`, {
    // Fast while words are arriving.
    interval: 300,
  });
  const send = useSend<string>(text => [`/sessions/${sessionId}/messages`, 'POST', { text }]);
  const stop = useSend<void>(() => [`/sessions/${sessionId}/stop`]);
  const restore = useSend<number>(eventIndex => [`/sessions/${sessionId}/restore`, 'POST', { eventIndex }]);
  const end = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  // Follow new words only while the reader is at the bottom; scrolling up to read stays put.
  const following = useRef(true);
  // Scrolled up to read: a button back to the newest, marked when something arrived meanwhile.
  const [behind, setBehind] = useState<false | number>(false);
  const count = session.data?.events.length;
  useEffect(() => {
    following.current = true;
    setBehind(false);
  }, [sessionId]);
  // Braces: scrollIntoView returns a promise in some browsers, which React would take for a cleanup.
  useEffect(() => {
    if (following.current) end.current?.scrollIntoView({ block: 'end' });
  }, [count, sessionId, session.data?.partial]);

  if (!session.data)
    return session.error ? (
      <p className="p-4 text-sm text-muted-foreground">{session.error.message}</p>
    ) : (
      <div className="mx-auto w-full max-w-2xl p-4">
        <Empty>Loading…</Empty>
      </div>
    );
  const working = session.data.status === 'working';
  const lastAsked = session.data.events.findLastIndex(e => e.type === 'user');
  const lastPlan = session.data.events.findLastIndex(e => e.type === 'step' && e.verb === 'Planned');
  const asked = session.data.events.findLast(e => e.type === 'user')?.at ?? session.data.createdAt;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto"
        onScroll={e => {
          const el = e.currentTarget;
          following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          setBehind(b => (following.current ? false : b === false ? (count ?? 0) : b));
        }}
      >
        <div className="mx-auto max-w-2xl space-y-3 p-4">
          {groupSteps(session.data.events).map(group =>
            group.events[0]!.type === 'step' ? (
              <div key={group.start} className="space-y-0.5 border-l-2 border-border pl-3">
                {group.events.map((event, j) => (
                  <Event key={group.start + j} event={event} latestPlan={group.start + j === lastPlan} />
                ))}
              </div>
            ) : (
              <Event
                key={group.start}
                event={group.events[0]!}
                onRestore={
                  group.events[0]!.type === 'user' && group.events[0]!.checkpoint && !working
                    ? () => restore.mutate(group.start)
                    : undefined
                }
                // Only your last message: put the files back to before it, then send the new words.
                onRetry={
                  session.data!.status === 'failed' && group.events[0]!.type === 'error' && group.start === session.data!.events.length - 1 && lastAsked >= 0
                    ? () => send.mutate((session.data!.events[lastAsked] as { text: string }).text)
                    : undefined
                }
                onEdit={
                  group.start === lastAsked && group.events[0]!.type === 'user' && group.events[0]!.checkpoint && !working
                    ? text => restore.mutate(group.start, { onSuccess: () => send.mutate(text) })
                    : undefined
                }
              />
            ),
          )}
          {session.data.partial && (
            <div className="text-sm">
              <Markdown>{session.data.partial.split('```json')[0]!}</Markdown>
            </div>
          )}
          {chatBlocks.map(({ id, Component }) => (
            <Component key={id} sessionId={sessionId} />
          ))}
          {working && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle size={14} className="shrink-0 animate-spin" />
              <span className="min-w-0 truncate">
                Working for {elapsed(asked)}
                {/* What it is doing this moment, so a long wait reads as progress. */}
                {session.data.activity && !/^working$/i.test(session.data.activity) && <span className="text-muted-foreground/80"> · {session.data.activity}</span>}
              </span>
            </p>
          )}
          <div ref={end} />
        </div>
      </div>
      {behind !== false && (
        <button
          className="gk-pop absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground shadow-md hover:text-foreground"
          onClick={() => ((following.current = true), setBehind(false), end.current?.scrollIntoView({ block: 'end', behavior: 'smooth' }))}
        >
          <ArrowDown size={12} />
          {(count ?? 0) > behind ? 'New since you scrolled up' : working ? 'Back to what it is doing' : 'Back to the latest'}
        </button>
      )}
      </div>
      <div className="gk-corner-aware mx-auto w-full max-w-2xl p-3">
        {!!session.data.queued?.length && <Waiting sessionId={sessionId} queued={session.data.queued} working={working} />}
        <Composer
          placeholder={placeholder}
          queues
          autoFocus
          busy={working}
          error={send.error ?? stop.error ?? restore.error}
          onSend={(text, _mode, done) => send.mutate(text, { onSuccess: done })}
          onStop={() => stop.mutate()}
          commandScope={{ sessionId }}
        />
      </div>
    </div>
  );
}

/** Messages written while the agent works, docked on the composer until they reach it. */
function Waiting({ sessionId, queued, working }: { sessionId: string; queued: { id: string; text: string }[]; working: boolean }) {
  const take = useSend<string>(id => [`/sessions/${sessionId}/queued/${id}`, 'DELETE']);
  return (
    <div role="region" aria-label="Waiting to reach the agent" className="-mb-2 space-y-1 rounded-t-xl border border-b-0 border-border bg-muted/50 px-3 pb-4 pt-2">
      <p className="text-xs text-muted-foreground">
        {working ? 'Waiting for its next step, or for this turn to end' : 'Sending now'}
      </p>
      {queued.map(q => (
        <div key={q.id} className="flex items-start gap-2 text-sm">
          <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{q.text}</span>
          <button className="shrink-0 text-xs text-muted-foreground underline hover:text-foreground" onClick={() => take.mutate(q.id)}>
            Take back
          </button>
        </div>
      ))}
    </div>
  );
}
