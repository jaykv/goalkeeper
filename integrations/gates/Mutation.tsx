/**
 * Settings > Gates: whether this repository's tests would catch a bug. Opt-in, scheduled, and
 * never in a change's way: the tool and command are read from the repository, the person picks.
 */
import { ago, AskFirst, Button, Card, field, Problem } from '@goalkeeper/sdk/ui';
import { useApi, useSend } from '@goalkeeper/sdk/web';
import { useState } from 'react';
import type { MutationGate, MutationRun, MutationSetup, MutationTool } from './api.ts';

const EVERY = [
  [1, 'Every day'],
  [7, 'Every week'],
  [14, 'Every two weeks'],
] as const;

export function MutationGates({ repoId }: { repoId: string }) {
  const found = useApi<{ gates: (MutationGate & { running: boolean })[]; runs: MutationRun[] }>(`/gates/mutation?repoId=${repoId}`, { interval: 15000 });
  const detected = useApi<MutationSetup[]>(`/gates/mutation/detect/${repoId}`, { interval: false });
  const add = useSend<{ tool: MutationTool; command: string; everyDays: number }>(g => ['/gates/mutation', 'POST', { ...g, repoId }]);
  const every = useSend<{ id: string; everyDays: number }>(({ id, everyDays }) => [`/gates/mutation/${id}/every`, 'POST', { everyDays }]);
  const runNow = useSend<string>(id => [`/gates/mutation/${id}/run`, 'POST']);
  const remove = useSend<string>(id => [`/gates/mutation/${id}`, 'DELETE']);
  const [commands, setCommands] = useState<Record<string, string>>({});
  const [days, setDays] = useState(7);
  const gates = found.data?.gates ?? [];
  const runs = found.data?.runs ?? [];
  const offer = (detected.data ?? []).filter(d => !gates.some(g => g.tool === d.tool));
  if (!gates.length && !offer.length) return null;
  return (
    <Card className="space-y-2" data-testid="mutation-gates">
      <p className="text-sm font-medium">Would your tests catch a bug?</p>
      <p className="text-xs text-muted-foreground">
        Mutation testing plants small bugs in a copy of the code, one at a time, and runs the tests on each. The share they catch is a truer measure than coverage. It takes minutes to hours, so it runs
        on a schedule and never holds a change back. Bugs the tests missed come to Needs you as one card, with file and line.
      </p>
      {gates.map(g => {
        const own = runs.filter(r => r.gateId === g.id);
        const last = own.at(-1);
        return (
          <div key={g.id} className="space-y-1 border-t border-border/60 pt-2" data-testid="mutation-gate">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm">
                  {g.tool} <code className="text-xs">{g.command}</code>
                </p>
                <p className="text-xs text-muted-foreground" data-testid="mutation-latest">
                  {g.running
                    ? 'Running now…'
                    : !last
                      ? 'Not run yet. It starts within ten minutes.'
                      : last.error
                        ? `Last run ${ago(last.createdAt)} did not finish.`
                        : `Last run ${ago(last.createdAt)}: caught ${last.total ? Math.round((last.killed / last.total) * 100) : 0}% (${last.killed} of ${last.total}), ${last.survived} missed.`}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <select className={`${field} w-auto py-1`} value={g.everyDays} onChange={e => every.mutate({ id: g.id, everyDays: Number(e.target.value) }, { onSuccess: () => void found.refetch() })} aria-label="How often">
                  {EVERY.map(([n, label]) => (
                    <option key={n} value={n}>
                      {label}
                    </option>
                  ))}
                  {!EVERY.some(([n]) => n === g.everyDays) && <option value={g.everyDays}>Every {g.everyDays} days</option>}
                </select>
                <Button size="sm" variant="ghost" disabled={g.running || runNow.isPending} onClick={() => runNow.mutate(g.id, { onSuccess: () => void found.refetch() })} data-testid="mutation-run">
                  Run now
                </Button>
                <AskFirst size="sm" variant="ghost" ask={`Stop mutation testing with ${g.tool}? Its past scores are kept.`} yes="Stop" onYes={() => remove.mutate(g.id, { onSuccess: () => void found.refetch() })}>
                  Remove
                </AskFirst>
              </div>
            </div>
            {last?.error && <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-muted p-2 text-xs">{last.error.slice(-1500)}</pre>}
          </div>
        );
      })}
      {offer.map(d => {
        const command = commands[d.tool] ?? d.command;
        return (
          <div key={d.tool} className="space-y-1 border-t border-border/60 pt-2" data-testid="mutation-offer">
            <p className="text-sm">
              {d.stack}: {d.tool} <span className="text-xs text-muted-foreground">from {d.from}</span>
            </p>
            {!d.ready && d.install && (
              <p className="text-xs text-muted-foreground">
                Not set up here yet. Add it to the repository first: <code>{d.install}</code>
              </p>
            )}
            <div className="flex flex-wrap items-center gap-1">
              <input className={`${field} min-w-48 flex-1 py-1`} value={command} onChange={e => setCommands(c => ({ ...c, [d.tool]: e.target.value }))} aria-label={`${d.tool} command`} />
              <select className={`${field} w-auto py-1`} value={days} onChange={e => setDays(Number(e.target.value))} aria-label="How often">
                {EVERY.map(([n, label]) => (
                  <option key={n} value={n}>
                    {label}
                  </option>
                ))}
              </select>
              <Button size="sm" disabled={!command.trim() || add.isPending} onClick={() => add.mutate({ tool: d.tool, command, everyDays: days }, { onSuccess: () => void found.refetch() })} data-testid="mutation-add">
                Run it {days === 1 ? 'daily' : days === 7 ? 'weekly' : 'every two weeks'}
              </Button>
            </div>
          </div>
        );
      })}
      <Problem error={add.error ?? every.error ?? runNow.error ?? remove.error} />
    </Card>
  );
}
