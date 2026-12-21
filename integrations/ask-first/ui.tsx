/** What other pages may show from Ask me first: the card for an agent waiting on a person. Web only. */
import { Button, Problem } from '@goalkeeper/sdk/ui';
import { useApi, useSend } from '@goalkeeper/sdk/web';
import { Hand } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Answer, Ask } from './api.ts';

const VERB = { command: 'run', edit: 'change', network: 'reach', other: 'use' } as const;

/**
 * The asks a session is waiting on, oldest first, each answered with one key when no field has the
 * keyboard: y allows it once, a allows that kind for the rest of the session, n says no (and why).
 * Shows nothing when Ask me first is off or nothing waits.
 */
export function Asks({ sessionId, keys = true }: { sessionId: string; keys?: boolean }) {
  const state = useApi<{ waiting: Ask[] }>(`/ask-first/sessions/${sessionId}`, { interval: 1000 });
  const ask = state.data?.waiting[0];
  if (!ask) return null;
  return <Card key={ask.id} ask={ask} more={state.data!.waiting.length - 1} keys={keys} />;
}

function Card({ ask, more, keys }: { ask: Ask; more: number; keys: boolean }) {
  const [saying, setSaying] = useState(false);
  const [reason, setReason] = useState('');
  const box = useRef<HTMLInputElement>(null);
  const [command, setCommand] = useState<string>();
  const changed = command !== undefined && command.trim() !== '' && command !== ask.editable;
  const send = useSend<{ answer: Answer; reason?: string }>(body => [`/ask-first/asks/${ask.id}`, 'POST', { ...body, ...(changed && body.answer !== 'deny' && { command }) }]);
  useEffect(() => {
    if (!keys) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || t.closest('input, textarea, select, [contenteditable]') || send.isPending) return;
      if (e.key === 'y') send.mutate({ answer: 'allow' });
      else if (e.key === 'a') send.mutate({ answer: 'always' });
      else if (e.key === 'n') {
        e.preventDefault();
        setSaying(true);
        setTimeout(() => box.current?.focus());
      } else return;
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [keys, ask.id, send.isPending]);
  const kind = ask.kind === 'command' ? 'Run this command' : ask.kind === 'edit' ? 'Change this file' : 'Do this';
  return (
    <div className="space-y-2 rounded-xl border border-amber-500/50 bg-amber-500/5 p-3 text-sm" role="alert" data-testid="ask-first">
      <p className="flex items-center gap-2 font-medium">
        <Hand size={14} className="text-amber-800 dark:text-amber-400" aria-hidden /> {kind}?
        {more > 0 && <span className="text-xs font-normal text-muted-foreground">{more} more after this</span>}
      </p>
      {ask.why && <p className="text-xs text-muted-foreground">{ask.why}</p>}
      {command !== undefined ? (
        <textarea
          autoFocus
          aria-label="The command to run"
          className="w-full resize-none rounded-lg border border-border bg-card px-3 py-2 font-mono text-xs outline-none focus:border-foreground/40"
          rows={Math.min(8, command.split('\n').length + 1)}
          value={command}
          onChange={e => setCommand(e.target.value)}
          onKeyDown={e => e.key === 'Escape' && setCommand(undefined)}
        />
      ) : (
        <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-card px-3 py-2 font-mono text-xs">{ask.what}</pre>
      )}
      <Problem error={send.error} />
      {saying ? (
        <form
          className="flex gap-2"
          onSubmit={e => {
            e.preventDefault();
            send.mutate({ answer: 'deny', reason });
          }}
        >
          <input
            ref={box}
            className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2 py-1 text-xs outline-none focus:border-foreground/40"
            placeholder="Why not, or what to do instead (Enter sends, may be empty)"
            value={reason}
            onChange={e => setReason(e.target.value)}
            onKeyDown={e => e.key === 'Escape' && setSaying(false)}
            aria-label="Why not"
            data-testid="ask-reason"
          />
          <Button type="submit" disabled={send.isPending}>
            Say no
          </Button>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => send.mutate({ answer: 'allow' })} disabled={send.isPending}>
            {changed ? 'Run it like this' : 'Allow once'}{keys && <kbd className="ml-1 text-[10px] opacity-80">y</kbd>}
          </Button>
          <Button variant="ghost" onClick={() => send.mutate({ answer: 'always' })} disabled={send.isPending}>
            Allow every {ask.kind === 'command' ? 'command' : ask.kind === 'edit' ? 'file change' : 'call like it'} in this session
            {keys && <kbd className="ml-1 text-[10px]">a</kbd>}
          </Button>
          <Button variant="ghost" onClick={() => (setSaying(true), setTimeout(() => box.current?.focus()))} disabled={send.isPending}>
            No{keys && <kbd className="ml-1 text-[10px]">n</kbd>}
          </Button>
          {ask.editable !== undefined && command === undefined && (
            <Button variant="ghost" onClick={() => setCommand(ask.editable)} disabled={send.isPending}>
              Edit first
            </Button>
          )}
          <span className="text-xs text-muted-foreground">The agent waits for you; it would {VERB[ask.kind]} this inside its own copy.</span>
        </div>
      )}
    </div>
  );
}
