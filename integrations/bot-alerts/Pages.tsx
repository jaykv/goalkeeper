import { ago, AskFirst, Button, Card, Empty, field } from '@goalkeeper/sdk/ui';
import { useApi, useSend } from '@goalkeeper/sdk/web';
import { useState } from 'react';
import type { AlertHook } from './api.ts';

function Address({ hook, name }: { hook: AlertHook; name: string }) {
  const [match, setMatch] = useState(hook.match ?? '');
  const save = useSend<{ match?: string; newSecret?: boolean }>(b => [`/bot-alerts/${hook.id}`, 'POST', b]);
  const stop = useSend<void>(() => [`/bot-alerts/${hook.id}`, 'DELETE']);
  const url = `${location.origin}/in/alerts`;
  return (
    <Card className="space-y-2">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-medium">{name}</p>
        <div className="flex shrink-0 gap-1">
          <AskFirst size="sm" variant="ghost" ask="Make a new token? The old one stops working." yes="New token" onYes={() => save.mutate({ newSecret: true })}>
            New token
          </AskFirst>
          <AskFirst size="sm" variant="ghost" ask={`Stop waking ${name} on alerts? Its address stops working.`} yes="Stop" onYes={() => stop.mutate()}>
            Stop
          </AskFirst>
        </div>
      </div>
      <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded bg-muted p-2 text-xs" data-testid="alert-curl">{`curl -X POST ${url} \\\n  -H 'Authorization: Bearer ${hook.secret}' \\\n  -d 'checkout p95 latency 2.4s (was 400ms) since 14:02'`}</pre>
      <div className="flex items-center gap-2">
        <input className={field} value={match} onChange={e => setMatch(e.target.value)} placeholder="Only alerts containing… (empty: every alert)" />
        <Button size="sm" disabled={match === (hook.match ?? '')} onClick={() => save.mutate({ match })}>
          Save
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {hook.last
          ? `${hook.received} received. Last ${ago(hook.last.at)}: ${hook.last.woke ? 'woke it' : 'it was busy, so it waits and wakes it when free'}.`
          : 'Nothing received yet.'}
        {hook.waiting && hook.folded > 0 && ` ${hook.folded} more folded into the waiting one.`}
      </p>
    </Card>
  );
}

export function AlertsSettings() {
  const bots = useApi<{ id: string; name: string }[]>('/bots').data ?? [];
  const hooks = useApi<AlertHook[]>('/bot-alerts');
  const add = useSend<string>(id => [`/bot-alerts/${id}`, 'POST', {}]);
  const free = bots.filter(b => !hooks.data?.some(h => h.id === b.id));
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Give a Bot its own address, and point your monitoring, error tracker or uptime check at it. Each alert wakes that Bot to find the cause and fix it; its change still passes the
        gates and waits for you. Alerts that come while it works are folded into one.
      </p>
      {hooks.data?.map(h => <Address key={h.id} hook={h} name={bots.find(b => b.id === h.id)?.name ?? 'A Bot'} />)}
      {bots.length === 0 ? (
        <Empty>Make a Bot first: alerts wake a Bot whose goal they belong to.</Empty>
      ) : (
        free.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {free.map(b => (
              <Button key={b.id} size="sm" onClick={() => add.mutate(b.id)} data-testid="alert-add">
                Wake {b.name} on alerts
              </Button>
            ))}
          </div>
        )
      )}
    </div>
  );
}
