import { schema } from '@json-render/react/schema';
import { defineCatalog } from '@json-render/core';
import { defineRegistry, JSONUIProvider, Renderer } from '@json-render/react';
import { Button, Card } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi, useSend } from '@goalkeeper/sdk/web';
import { createContext, useContext } from 'react';
import { components } from './catalog.ts';
import type { Panel } from './server.ts';

const catalog = defineCatalog(schema, { components: components as any, actions: {} });

const TONES: Record<string, string> = { good: 'text-green-700 dark:text-green-400', warning: 'text-amber-800 dark:text-amber-400', bad: 'text-red-700 dark:text-red-400' };
const Send = createContext<(text: string) => void>(() => {});

function Reply({ label, say }: { label: string; say: string }) {
  const send = useContext(Send);
  // The words are an agent's and would be sent as yours, so you see them first.
  return (
    <Button size="sm" title={say} onClick={() => confirm(`Send this as your message?\n\n${say}`) && send(say)}>
      {label}
    </Button>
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
};

const { registry } = defineRegistry(catalog, { components: drawn as any });

function Panels({ sessionId }: { sessionId: string }) {
  const panels = useApi<Panel[]>(`/sessions/${sessionId}/panels`, { interval: 700 });
  const send = useSend<string>(text => [`/sessions/${sessionId}/messages`, 'POST', { text }]);
  return (
    <Send.Provider value={text => send.mutate(text)}>
      {panels.data?.map(panel => (
        <Card key={panel.id} className="space-y-2" >
          <JSONUIProvider registry={registry}>
            <Renderer spec={panel.spec} registry={registry} />
          </JSONUIProvider>
        </Card>
      ))}
    </Send.Provider>
  );
}

export default defineWebIntegration({ chatBlocks: [{ id: 'generative-ui', Component: Panels }] });
