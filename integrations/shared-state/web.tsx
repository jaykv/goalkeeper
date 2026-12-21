/** The session's shared draft: values you and the agent both edit, in a panel beside the chat. */
import { AskFirst, Button, Empty, field, Markdown, Problem, Toggle } from '@goalkeeper/sdk/ui';
import type { Session } from '@goalkeeper/sdk';
import { defineWebIntegration, useApi, useSend } from '@goalkeeper/sdk/web';
import { useQueryClient } from '@tanstack/react-query';
import { FilePenLine, PenLine, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useLive } from '../sessions/ui.tsx';

type State = Record<string, unknown>;
type Change = { op: 'add' | 'remove'; path: string; value?: unknown }[];
const at = (key: string) => `/${key.replace(/~/g, '~0').replace(/\//g, '~1')}`;
const isText = (value: unknown): value is string => typeof value === 'string';

/** The draft as the chat's stream has it, and as last read once that ends: the stream's last word stands until the next reading. */
function useDraft(sessionId: string, interval: number) {
  const path = `/shared-state/${sessionId}`;
  const kept = useApi<State>(path, { interval });
  const live = useLive(sessionId);
  const client = useQueryClient();
  const streamed = live?.state;
  useEffect(() => {
    if (streamed) client.setQueryData([path], streamed);
  }, [client, path, streamed]);
  return { live, state: (streamed as State | undefined) ?? kept.data };
}

/** What the agent is writing right now, by name: its words so far are shown, and yours wait. */
const beingWritten = (live: ReturnType<typeof useLive>) =>
  new Set((live?.live ?? []).flatMap(i => (i.kind === 'call' && i.tool.endsWith('draft_write') ? [/"key"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(i.args)?.[1] ?? ''] : [])));

/** Text you can edit; saved a moment after you stop typing. */
function Words({ name, value, writing, save }: { name: string; value: string; writing: boolean; save: (v: string) => void }) {
  const [mine, setMine] = useState<string>();
  const [editing, setEditing] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const long = value.length > 80 || value.includes('\n') || writing;
  useEffect(() => {
    if (writing && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [value, writing]);
  // What you typed is kept on screen until the saved copy says the same.
  useEffect(() => {
    if (mine === value) setMine(undefined);
  }, [mine, value]);
  const type = (text: string) => {
    setMine(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => save(text), 500);
  };
  const shown = mine ?? value;
  if (!long) return <input className={field} aria-label={name} value={shown} onChange={e => type(e.target.value)} />;
  return (
    <div className="space-y-2">
      {!writing && (
        <Button size="sm" variant="ghost" aria-label={editing ? `Done editing ${name}` : `Edit ${name}`} onClick={() => setEditing(!editing)}>
          <PenLine size={12} /> {editing ? 'Done' : 'Edit'}
        </Button>
      )}
      {editing && !writing ? (
        <textarea className={`${field} min-h-64 font-mono text-xs`} aria-label={name} rows={Math.min(30, shown.split('\n').length + 2)} value={shown} onChange={e => type(e.target.value)} />
      ) : (
        <div ref={box} className="max-h-[60vh] overflow-auto rounded-lg border border-border bg-card p-3 text-sm" data-testid="draft-text">
          <Markdown>{shown}</Markdown>
        </div>
      )}
    </div>
  );
}

function Structured({ name, value, save }: { name: string; value: unknown; save: (v: unknown) => void }) {
  const [mine, setMine] = useState<string>();
  const [wrong, setWrong] = useState(false);
  const text = mine ?? JSON.stringify(value, null, 2);
  return (
    <div className="space-y-1">
      <textarea
        className={`${field} font-mono text-xs`}
        aria-label={name}
        rows={Math.min(16, text.split('\n').length + 1)}
        value={text}
        onChange={e => setMine(e.target.value)}
        onBlur={() => {
          if (mine === undefined) return;
          try {
            save(JSON.parse(mine));
            setMine(undefined);
            setWrong(false);
          } catch {
            setWrong(true);
          }
        }}
      />
      {wrong && <p className="text-xs text-red-700 dark:text-red-400">That is not JSON yet, so it is not saved.</p>}
    </div>
  );
}

function Draft({ session }: { session: Session }) {
  const { live, state } = useDraft(session.id, 2000);
  const send = useSend<Change>(patch => [`/shared-state/${session.id}`, 'POST', { patch }]);
  const [name, setName] = useState('');
  const writing = beingWritten(live);
  if (!state) return <Empty>Loading…</Empty>;
  const set = (key: string, value: unknown) => send.mutate([{ op: 'add', path: at(key), value }]);
  return (
    <div className="space-y-5">
      <Problem error={send.error} />
      {Object.keys(state).length === 0 && <Empty>Nothing here yet. Ask the agent to draft something with you, such as release notes, or start it yourself below. You both edit it, and each sees what the other changes.</Empty>}
      {Object.entries(state).map(([key, value]) => (
        <section key={key} className="space-y-2" aria-label={key}>
          <div className="flex items-center gap-2">
            <h3 className="min-w-0 truncate text-sm font-medium">{key}</h3>
            {writing.has(key) && (
              <span className="flex items-center gap-1 text-xs text-blue-700 dark:text-blue-400" role="status">
                <PenLine size={12} className="animate-pulse" aria-hidden /> Being written
              </span>
            )}
            <span className="flex-1" />
            <AskFirst size="sm" variant="ghost" className="text-muted-foreground" aria-label={`Remove ${key}`} title="Remove" ask={`Remove "${key}"?`} yes="Remove" onYes={() => send.mutate([{ op: 'remove', path: at(key) }])}>
              <X size={13} />
            </AskFirst>
          </div>
          {isText(value) ? (
            <Words name={key} value={value} writing={writing.has(key)} save={v => set(key, v)} />
          ) : typeof value === 'boolean' ? (
            <Toggle checked={value} onChange={v => set(key, v)} title={key}>{value ? 'Yes' : 'No'}</Toggle>
          ) : typeof value === 'number' ? (
            <input className={field} type="number" step="any" aria-label={key} defaultValue={value} key={value} onBlur={e => e.target.value !== '' && Number(e.target.value) !== value && set(key, Number(e.target.value))} />
          ) : (
            <Structured name={key} value={value} save={v => set(key, v)} />
          )}
        </section>
      ))}
      <form
        className="flex gap-2 border-t border-border pt-3"
        onSubmit={e => {
          e.preventDefault();
          if (!name.trim() || name.trim() in state) return;
          set(name.trim(), '# ' + name.trim() + '\n');
          setName('');
        }}
      >
        <input className={field} aria-label="Name a new part" placeholder="Start another, such as release notes" value={name} onChange={e => setName(e.target.value)} />
        <Button type="submit" size="sm" disabled={!name.trim() || name.trim() in state}>
          Add
        </Button>
      </form>
    </div>
  );
}

/** In the chat: that there is something you are writing together, one press from it. */
function InChat({ sessionId }: { sessionId: string }) {
  const { live, state } = useDraft(sessionId, 3000);
  const names = Object.keys(state ?? {});
  if (!names.length) return null;
  const busy = beingWritten(live).size > 0;
  return (
    <Link to={`/sessions/${sessionId}?tab=draft`} className="flex w-fit max-w-full items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm hover:border-foreground/40" data-testid="draft-link">
      <FilePenLine size={14} className={`shrink-0 text-muted-foreground ${busy ? 'animate-pulse' : ''}`} aria-hidden />
      <span className="min-w-0 truncate">{names.join(', ')}</span>
      <span className="shrink-0 text-xs text-muted-foreground">{busy ? 'being written' : 'open and edit together'}</span>
    </Link>
  );
}

export default defineWebIntegration({
  sessionTabs: [{ id: 'draft', label: 'Draft', order: 4.5, Component: Draft }],
  chatBlocks: [{ id: 'shared-state', Component: InChat }],
});
