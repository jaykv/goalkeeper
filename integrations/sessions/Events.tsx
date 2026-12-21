/** How each thing in a session's conversation is drawn: what was kept, and what is still happening. */
import { AskFirst, Button, Markdown } from '@goalkeeper/sdk/ui';
import type { SessionEvent, Source } from '@goalkeeper/sdk';
import { Check, Circle, CircleCheck, CircleX, Lightbulb, ListChecks, ChevronRight, Copy, FileText, GitBranch, Globe, LoaderCircle, Pencil, RotateCcw, Scissors, Search, SquareTerminal, Users, Wrench } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { LiveItem } from './api.ts';
import { Attached } from './attached.tsx';
import { partOf } from './feed.ts';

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

/** A press in something the agent drew, which reaches it as AG-UI words it: said here as what you did. */
function Pressed({ text }: { text: string }) {
  if (!text.startsWith('A2UI user action:')) return <Folded text={text} />;
  let action: { name?: string; context?: Record<string, unknown> };
  try {
    action = JSON.parse(text.slice(text.indexOf('\n')));
  } catch {
    return <Folded text={text} />;
  }
  const sent = Object.entries(action.context ?? {});
  return (
    <>
      <span className="text-muted-foreground">Pressed</span> {String(action.name).replace(/[-_]/g, ' ')}
      {sent.length > 0 && <Folded text={`\n${sent.map(([k, v]) => `${k.replace(/[-_]/g, ' ')}: ${Array.isArray(v) && v.every(x => typeof x === 'string') ? v.join(', ') : typeof v === 'string' ? v : JSON.stringify(v)}`).join('\n')}`} />}
    </>
  );
}

/** Where an answer comes from, each once: the passage under the pointer, the page behind the press. */
function Sources({ sources }: { sources: Source[] }) {
  const once = sources.filter((s, i) => sources.findIndex(o => (o.url ?? o.title) === (s.url ?? s.title)) === i);
  const chip = 'flex max-w-64 items-center gap-1.5 rounded-full border border-border px-2 py-0.5';
  return (
    <ul className="flex flex-wrap items-center gap-1.5 pt-1 text-xs" aria-label="Sources">
      {once.map((s, i) => (
        <li key={i} title={s.quote}>
          {s.url && /^https?:\/\//.test(s.url) ? (
            <a href={s.url} target="_blank" rel="noreferrer" className={`${chip} hover:bg-muted`}>
              <Globe size={11} className="shrink-0 text-muted-foreground" aria-hidden />
              <span className="truncate">{s.title}</span>
              <span className="shrink-0 text-muted-foreground">{new URL(s.url).hostname.replace(/^www\./, '')}</span>
            </a>
          ) : (
            <span className={chip}>
              <FileText size={11} className="shrink-0 text-muted-foreground" aria-hidden />
              <span className="truncate">{s.title}</span>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Copies a reply as written (its Markdown), shown under the pointer so the chat stays quiet. */
function CopyText({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="absolute -top-1 right-0 flex h-6 items-center gap-1 rounded-md bg-background px-1.5 text-xs text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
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

/** A length of time as people say it. */
const spell = (ms: number) => {
  const seconds = ms / 1000;
  if (seconds < 10) return `${seconds.toFixed(1)}s`;
  return seconds < 60 ? `${Math.round(seconds)}s` : `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`;
};
/** Under this a duration says nothing. */
const NOTICED_MS = 500;
const tokens = (n: number) => (n < 1000 ? String(n) : n < 1_000_000 ? `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k` : `${(n / 1_000_000).toFixed(1)}M`);

const Took = ({ ms }: { ms?: number }) => (ms !== undefined && ms >= NOTICED_MS ? <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{spell(ms)}</span> : null);

/** Counts up while something runs. */
export function Ticking({ since, className = 'ml-auto text-xs text-muted-foreground' }: { since: number; className?: string }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick(n => n + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.round((Date.now() - since) / 1000));
  return seconds < 1 ? null : <span className={`shrink-0 tabular-nums ${className}`}>{seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`}</span>;
}

const Fold = () => <ChevronRight size={13} className="shrink-0 text-muted-foreground transition-transform [details[open]>summary>&]:rotate-90" aria-hidden />;
const ROW = 'flex list-none items-center gap-2 rounded-md py-0.5 hover:bg-card [&::-webkit-details-marker]:hidden';

/** What a finished turn took: quiet, under the answer. */
function TurnLine({ event }: { event: Extract<SessionEvent, { type: 'turn' }> }) {
  const { usage } = event;
  const full = usage?.contextTokens && usage.contextWindow ? Math.min(100, Math.round((usage.contextTokens / usage.contextWindow) * 100)) : undefined;
  const parts = [
    `${spell(event.ms)}`,
    usage?.inputTokens !== undefined && `${tokens(usage.inputTokens)} in`,
    usage?.outputTokens !== undefined && `${tokens(usage.outputTokens)} out`,
    usage?.costUsd !== undefined && (usage.costUsd < 0.01 ? 'under 1¢' : `$${usage.costUsd.toFixed(2)}`),
  ].filter(Boolean);
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 text-xs tabular-nums text-muted-foreground" data-testid="turn-line">
      {parts.join(' · ')}
      {full !== undefined && (
        <span className="flex items-center gap-1.5" title={`The conversation fills ${tokens(usage!.contextTokens!)} of the ${tokens(usage!.contextWindow!)} tokens the model can hold`}>
          ·
          <span className="h-1 w-10 overflow-hidden rounded-full bg-muted" aria-hidden>
            <span className={`block h-full ${full > 80 ? 'bg-amber-600' : 'bg-muted-foreground/60'}`} style={{ width: `${full}%` }} />
          </span>
          {full}% of context
        </span>
      )}
    </p>
  );
}

/** Something goalkeeper did around the agent, across the conversation rather than in it. */
const Marker = ({ icon: Icon, children }: { icon: typeof Scissors; children: ReactNode }) => (
  <p className="flex items-center gap-2 text-xs text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
    <Icon size={12} aria-hidden />
    <span className="min-w-0 max-w-[80%] break-words">{children}</span>
  </p>
);

/** What an agent it delegated to said and did, under the step that handed it the work. */
const Helped = ({ children }: { children: ReactNode }) => <div className="ml-1.5 mt-1 space-y-1.5 border-l-2 border-border pl-3">{children}</div>;

export function Event({ sessionId, event, onBranch, onRestore, onEdit, onRetry, latestPlan, inside }: { sessionId: string; event: SessionEvent; onBranch?: () => void; onRestore?: () => void; onEdit?: (text: string) => void; onRetry?: () => void; latestPlan?: boolean; /** What the agent this step delegated to did. */ inside?: ReactNode }) {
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
      <div className="group ml-auto flex max-w-[85%] items-center justify-end gap-2">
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
        {onBranch && (
          <button
            className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground opacity-0 hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
            aria-label="Branch from here"
            title="Branch from here: a new session from before this message, and this one stays as it is"
            onClick={onBranch}
          >
            <GitBranch size={13} />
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
        <div className="min-w-0">
          <Attached sessionId={sessionId} files={event.files} className="mb-1.5 justify-end" />
          <div className="ml-auto w-fit whitespace-pre-wrap break-words rounded-2xl bg-muted px-4 py-2.5 text-sm" data-testid="user-message">
            <Pressed text={event.text} />
          </div>
        </div>
      </div>
    );
  }
  if (event.type === 'turn') return <TurnLine event={event} />;
  if (event.type === 'text') {
    const { said, plan } = splitPlan(event.text);
    return (
      <div className="group relative space-y-1 pr-16 text-sm">
        {said && <Markdown>{said}</Markdown>}
        {event.sources && <Sources sources={event.sources} />}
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
      <details className="text-sm">
        <summary className="flex list-none items-center gap-2 rounded-md py-0.5 text-muted-foreground hover:bg-card [&::-webkit-details-marker]:hidden">
          <Lightbulb size={13} className="shrink-0" aria-hidden />
          <span className="shrink-0">{event.ms !== undefined && event.ms >= 1000 ? `Thought for ${spell(event.ms)}` : 'Thought'}</span>
          <span className="min-w-0 truncate text-xs italic [details[open]>summary>&]:invisible">{event.text.split('\n')[0]}</span>
          <ChevronRight size={13} className="ml-auto shrink-0 transition-transform [details[open]>summary>&]:rotate-90" aria-hidden />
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
      <details open={latestPlan} className="text-sm">
        <summary className="flex list-none items-center gap-2 rounded-md py-0.5 hover:bg-card [&::-webkit-details-marker]:hidden">
          <ListChecks size={13} className="shrink-0 text-muted-foreground" aria-hidden />
          <span className="shrink-0 text-muted-foreground">Plan</span>
          <span className="text-xs text-muted-foreground">{event.target}</span>
          <ChevronRight size={13} className="ml-auto shrink-0 text-muted-foreground transition-transform [details[open]>summary>&]:rotate-90" aria-hidden />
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
  if (event.verb === 'Compacted') return <Marker icon={Scissors}>To make room, {event.target}</Marker>;
  if (event.verb === 'Branched') return <Marker icon={GitBranch}>Branched {event.target}</Marker>;
  if (event.verb === 'Retried' || event.verb === 'Fell back') return <Marker icon={RotateCcw}>{event.verb === 'Retried' ? 'Tried again on' : 'Switched model:'} {event.target}</Marker>;
  const Icon = event.call?.failed ? CircleX : stepIcon(event.verb);
  const label = (
    <>
      <Icon size={13} className={`shrink-0 ${event.call?.failed ? 'text-red-700 dark:text-red-400' : 'text-muted-foreground'}`} aria-label={event.call?.failed ? 'Failed' : undefined} aria-hidden={!event.call?.failed} />
      <span className="shrink-0 text-muted-foreground">{event.verb}</span>
      <span className="min-w-0 truncate font-mono text-xs">{event.target}</span>
      <span className="ml-auto" />
      <Took ms={event.call?.ms} />
    </>
  );
  if (!event.output && !inside)
    return (
      <>
        <div className="flex items-center gap-2 py-0.5 text-sm">{label}</div>
        <Attached sessionId={sessionId} files={event.files} className="py-1" />
      </>
    );
  const row = (
    <details className="text-sm">
      <summary className={ROW}>
        {label}
        <Fold />
      </summary>
      {inside && <Helped>{inside}</Helped>}
      {event.output && (isChange(event.output) ? <Change text={event.output} /> : event.call?.subagent ? <div className="mt-1 rounded-lg bg-card p-2"><Markdown>{event.output}</Markdown></div> : <pre className="mt-1 max-h-60 overflow-auto rounded-lg bg-card p-2 text-xs">{event.output}</pre>)}
    </details>
  );
  return event.files ? (
    <>
      {row}
      <Attached sessionId={sessionId} files={event.files} className="py-1" />
    </>
  ) : (
    row
  );
}

const isChange = (text: string) => text.split('\n').every(l => /^[-+] /.test(l));

/** What an edit changed: removed lines tinted red, added green. */
const Change = ({ text }: { text: string }) => (
  <pre className="mt-1 max-h-60 overflow-auto rounded-lg bg-card py-2 text-xs">
    {text.split('\n').map((line, i) => (
      <span key={i} className={`block px-2 ${line[0] === '+' ? 'bg-green-500/10 text-green-900 dark:text-green-300' : 'bg-red-500/10 text-red-900 dark:text-red-300'}`}>
        {line}
      </span>
    ))}
  </pre>
);

/** Text that is still growing, held at its newest line. */
function Growing({ className, children, text }: { className: string; children: ReactNode; text: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [text]);
  return (
    <div ref={box} className={className}>
      {children}
    </div>
  );
}

const DOING: [RegExp, string, string[]][] = [
  [/(^|_)write|create_file|^write$/i, 'Writing', ['file_path', 'path', 'key']],
  [/edit|str_replace/i, 'Editing', ['file_path', 'path']],
  [/^bash$|execute|shell/i, 'Running', ['description', 'command']],
  [/read|view/i, 'Reading', ['file_path', 'path']],
  [/^(task|agent)$/i, 'Delegating', ['description']],
];

/** Something the agent is in the middle of. */
export function Happening({ item, inside }: { item: LiveItem; inside?: ReactNode }) {
  if (item.kind === 'text') {
    const said = item.text.split('```json')[0]!;
    return said ? (
      <div className="text-sm" data-testid="writing">
        <Markdown>{said}</Markdown>
      </div>
    ) : null;
  }
  if (item.kind === 'thought')
    return (
      <div className="text-sm text-muted-foreground" data-testid="thinking">
        <p className="flex items-center gap-2 py-0.5">
          <Lightbulb size={13} className="shrink-0 animate-pulse" aria-hidden />
          Thinking
          <Ticking since={item.at} />
        </p>
        <Growing text={item.text} className="max-h-24 overflow-hidden border-l-2 border-border pl-3 text-xs">
          <p className="whitespace-pre-wrap">{item.text}</p>
        </Growing>
      </div>
    );
  // Before its arguments are whole there is no label yet: say what can be read of them so far.
  const [, verb, names] = DOING.find(([is]) => is.test(item.tool)) ?? [null, item.tool.replace(/^mcp__[^_]+__|^mastra_workspace_/, '').replace(/_/g, ' '), []];
  const target = partOf(item.args, ...names);
  const label = item.label ?? [verb, verb === 'Running' ? target?.split('\n')[0] : target?.split('/').pop()].filter(Boolean).join(' ');
  const writing = !item.output && /writ|edit|create|str_replace/i.test(item.tool) ? partOf(item.args, 'content', 'new_string', 'new_str') : undefined;
  return (
    <div className="text-sm" data-testid="doing">
      <p className="flex items-center gap-2 py-0.5">
        <LoaderCircle size={13} className="shrink-0 animate-spin text-blue-600" aria-hidden />
        {item.subagent && <Users size={13} className="shrink-0 text-muted-foreground" aria-hidden />}
        <span className="min-w-0 truncate">{label}</span>
        <Ticking since={item.at} />
      </p>
      {inside && <Helped>{inside}</Helped>}
      {writing && (
        <Growing text={writing} className="mt-1 max-h-40 overflow-hidden rounded-lg bg-card py-2 text-xs">
          <pre className="whitespace-pre-wrap break-words px-2 font-mono text-green-900 dark:text-green-300">{writing.split('\n').slice(-40).join('\n')}</pre>
        </Growing>
      )}
      {item.output && (
        <Growing text={item.output} className="mt-1 max-h-40 overflow-hidden rounded-lg bg-card p-2 text-xs">
          <pre className="whitespace-pre-wrap break-words font-mono">{item.output.split('\n').slice(-40).join('\n')}</pre>
        </Growing>
      )}
    </div>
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
