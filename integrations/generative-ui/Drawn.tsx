/**
 * What draws an agent's json-render spec. Loaded only when something is drawn, so json-render and its
 * schema library stay out of the first page load.
 */
import { schema } from '@json-render/react/schema';
import { defineCatalog } from '@json-render/core';
import { defineRegistry, JSONUIProvider, Renderer } from '@json-render/react';
import type { Spec } from '@json-render/core';
import { Button, field, AskFirst } from '@goalkeeper/sdk/ui';
import { useApi, useSend } from '@goalkeeper/sdk/web';
import { createContext, useContext, useState } from 'react';
import { components } from './catalog.ts';

const catalog = defineCatalog(schema, { components: components as any, actions: {} });

const TONES: Record<string, string> = { good: 'text-green-700 dark:text-green-400', warning: 'text-amber-800 dark:text-amber-400', bad: 'text-red-700 dark:text-red-400' };
const Send = createContext<(text: string) => void>(() => {});
/** Set on a Bot's own page: what Wake, Form and Log act on. Elsewhere they say where they work. */
const OnBot = createContext<string | undefined>(undefined);
/** Field labels by log and field name, from the forms on the same page, for a log's column names. */
const Labels = createContext<Record<string, Record<string, string>>>({});

function Reply({ label, say }: { label: string; say: string }) {
  const send = useContext(Send);
  // The words are an agent's and would be sent as yours, so you see them first.
  return (
    <AskFirst size="sm" title={say} ask="Send this as your message?" detail={say} yes="Send" onYes={() => send(say)}>
      {label}
    </AskFirst>
  );
}

const Elsewhere = ({ what }: { what: string }) => <p className="text-xs text-muted-foreground">{what} works on a Bot's page.</p>;

function Wake({ label, note }: { label: string; note: string }) {
  const botId = useContext(OnBot);
  const wake = useSend<void>(() => [`/bots/${botId}/wake`, 'POST', { note }]);
  if (!botId) return <Elsewhere what={`"${label}"`} />;
  return (
    <div className="space-y-1">
      <AskFirst size="sm" variant="primary" title={note} disabled={wake.isPending} ask="Wake it and ask:" detail={note} yes="Wake" onYes={() => wake.mutate(undefined)}>
        {label}
      </AskFirst>
      {wake.isSuccess && <p className="text-xs text-muted-foreground">Woken. Its answer comes to Needs you.</p>}
      {wake.error && <p className="text-xs text-red-700 dark:text-red-400">{wake.error.message}</p>}
    </div>
  );
}

interface FieldSpec {
  name: string;
  label: string;
  kind: 'text' | 'long' | 'number' | 'choice' | 'when' | 'yes-no';
  options?: string[];
  required?: boolean;
}

function Form({ log, title, submit, fields }: { log: string; title?: string; submit?: string; wake?: boolean; fields: FieldSpec[] }) {
  const botId = useContext(OnBot);
  const [values, setValues] = useState<Record<string, string>>({});
  const save = useSend<void>(() => [`/bots/${botId}/logs/${log}`, 'POST', { values }]);
  if (!botId) return <Elsewhere what={title ? `The form "${title}"` : 'A form'} />;
  const set = (name: string, value: string) => setValues(v => ({ ...v, [name]: value }));
  const missing = fields.some(f => f.required && !values[f.name]?.trim());
  return (
    <form
      className="space-y-2"
      onSubmit={e => {
        e.preventDefault();
        save.mutate(undefined, { onSuccess: () => setValues({}) });
      }}
    >
      {title && <p className="text-sm font-medium">{title}</p>}
      {fields.map(f => (
        <label key={f.name} className="block space-y-1">
          <span className="text-xs text-muted-foreground">
            {f.label}
            {f.required && ' *'}
          </span>
          {f.kind === 'long' ? (
            <textarea className={field} rows={3} value={values[f.name] ?? ''} onChange={e => set(f.name, e.target.value)} />
          ) : f.kind === 'choice' || f.kind === 'yes-no' ? (
            <select className={field} value={values[f.name] ?? ''} onChange={e => set(f.name, e.target.value)}>
              <option value="">Pick one</option>
              {(f.kind === 'yes-no' ? ['yes', 'no'] : (f.options ?? [])).map(o => (
                <option key={o} value={o}>{o}</option>
              ))}
            </select>
          ) : (
            <div className="flex gap-2">
              <input
                className={field}
                type={f.kind === 'number' ? 'number' : f.kind === 'when' ? 'datetime-local' : 'text'}
                value={values[f.name] ?? ''}
                onChange={e => set(f.name, e.target.value)}
              />
              {f.kind === 'when' && (
                <Button size="sm" type="button" onClick={() => set(f.name, new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16))}>
                  Now
                </Button>
              )}
            </div>
          )}
        </label>
      ))}
      <Button size="sm" variant="primary" type="submit" disabled={missing || save.isPending}>
        {submit || 'Save'}
      </Button>
      {save.isSuccess && <p className="text-xs text-muted-foreground">Saved. It reads this when it next wakes.</p>}
      {save.error && <p className="text-xs text-red-700 dark:text-red-400">{save.error.message}</p>}
    </form>
  );
}

function Log({ log, title, limit = 20 }: { log: string; title?: string; limit?: number }) {
  const botId = useContext(OnBot);
  const labels = useContext(Labels)[log] ?? {};
  const entries = useApi<{ id: string; at: number; values: Record<string, string> }[]>(`/bots/${botId}/logs/${log}`, { enabled: !!botId, interval: 3000 });
  if (!botId) return <Elsewhere what="A log" />;
  const rows = (entries.data ?? []).slice(0, limit);
  const columns = [...new Set(rows.flatMap(r => Object.keys(r.values)))];
  return (
    <div className="space-y-1">
      {title && <p className="text-xs text-muted-foreground">{title}</p>}
      {!rows.length ? (
        <p className="text-xs text-muted-foreground">Nothing logged yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr>
                <th className="border-b border-border p-1">Logged</th>
                {columns.map(c => (
                  <th key={c} className="border-b border-border p-1">{labels[c] ?? c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap border-b border-border p-1 text-muted-foreground">{new Date(r.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td>
                  {columns.map(c => (
                    <td key={c} className="border-b border-border p-1 align-top">{r.values[c] ?? ''}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

type Drawn = Record<string, (args: { props: any; children?: any }) => any>;

const drawn: Drawn = {
  Stack: ({ props, children }) => <div className={`flex gap-2 ${props.direction === 'row' ? 'flex-row flex-wrap' : 'flex-col'}`}>{children}</div>,
  Card: ({ props, children }) => (
    <div className="space-y-2 rounded-lg border border-border p-3">
      {props.title && <p className="text-sm font-medium">{props.title}</p>}
      {children}
    </div>
  ),
  Heading: ({ props }) => <h3 className="text-base font-medium">{props.text}</h3>,
  Text: ({ props }) => <p className={`text-sm ${TONES[props.tone] ?? ''}`}>{props.text}</p>,
  Stat: ({ props }) => (
    <div className="min-w-24">
      <p className="text-xs text-muted-foreground">{props.label}</p>
      <p className={`text-2xl ${TONES[props.tone] ?? ''}`}>{props.value}</p>
      {props.note && <p className="text-xs text-muted-foreground">{props.note}</p>}
    </div>
  ),
  Badge: ({ props }) => <span className={`self-start rounded-full border border-border px-2 py-0.5 text-xs ${TONES[props.tone] ?? ''}`}>{props.text}</span>,
  Table: ({ props }) => (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead>
          <tr>
            {props.columns.map((c: string, i: number) => (
              <th key={i} className="border-b border-border p-1">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {props.rows.map((row: string[], i: number) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j} className="border-b border-border p-1 align-top">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ),
  Bars: ({ props }) => {
    const top = Math.max(...props.items.map((i: { value: number }) => i.value), 1);
    return (
      <div className="space-y-1">
        {props.title && <p className="text-xs text-muted-foreground">{props.title}</p>}
        {props.items.map((item: { label: string; value: number }, i: number) => (
          <div key={i} className="flex items-center gap-2 text-xs">
            <span className="w-28 shrink-0 break-words">{item.label}</span>
            {/* One series: the reference blue, square at the baseline and round at the data end. */}
            <span className="h-3 rounded-r-[4px] bg-[#257de0] dark:bg-[#338ced]" style={{ width: `${(item.value / top) * 55}%` }} />
            <span className="tabular-nums">{item.value}</span>
          </div>
        ))}
      </div>
    );
  },
  Progress: ({ props }) => (
    <div className="text-xs">
      <p>
        {props.label}: {Math.round(props.percent)}%
      </p>
      <div role="progressbar" aria-label={props.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(props.percent)} className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-[#257de0] transition-[width] dark:bg-[#338ced]" style={{ width: `${Math.max(0, Math.min(100, props.percent))}%` }} />
      </div>
    </div>
  ),
  Checklist: ({ props }) => (
    <ul className="space-y-0.5 text-sm">
      {props.items.map((item: { text: string; done: boolean }, i: number) => (
        <li key={i} className={item.done ? 'text-muted-foreground line-through' : ''}>
          {item.done ? '✓' : '○'} {item.text}
        </li>
      ))}
    </ul>
  ),
  Reply: ({ props }) => <Reply {...(props as { label: string; say: string })} />,
  Wake: ({ props }) => <Wake {...(props as { label: string; note: string })} />,
  Form: ({ props }) => <Form {...(props as any)} />,
  Log: ({ props }) => <Log {...(props as any)} />,
};

/** One of the figures on its own, for a surface described in A2UI. */
export const Figure = ({ name, props }: { name: string; props: Record<string, unknown> }) => drawn[name]!({ props });

const { registry } = defineRegistry(catalog, { components: drawn as any });

/** A spec, drawn. Reply buttons in it call `send`; on a Bot's page, `botId` is what Wake, Form and Log act on. */
export default function Drawn({ spec, send, botId }: { spec: Spec; send?: (text: string) => void; botId?: string }) {
  const labels: Record<string, Record<string, string>> = {};
  for (const element of Object.values(spec.elements)) {
    if (element.type !== 'Form') continue;
    const { log, fields } = element.props as { log: string; fields: { name: string; label: string }[] };
    labels[log] = { ...labels[log], ...Object.fromEntries(fields.map(f => [f.name, f.label])) };
  }
  return (
    <Labels.Provider value={labels}>
    <OnBot.Provider value={botId}>
      <Send.Provider value={send ?? (() => {})}>
        <JSONUIProvider registry={registry}>
          <Renderer spec={spec} registry={registry} />
        </JSONUIProvider>
      </Send.Provider>
    </OnBot.Provider>
    </Labels.Provider>
  );
}
