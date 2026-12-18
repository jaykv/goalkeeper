import { ago, AskFirst, Button, Card, Empty, field, Labeled, Problem } from '@goalkeeper/sdk/ui';
import { useApi, useSend, useSlots } from '@goalkeeper/sdk/web';
import { Check, X } from 'lucide-react';
import { useState } from 'react';
import type { Repo } from '../repos/api.ts';
import { useCurrentRepo } from '../repos/ui.tsx';
import type { Gate, GateResult, GateRun, Layer, Suggestion } from './api.ts';
import type { Seen, Touched } from './learn.ts';
import { MutationGates } from './Mutation.tsx';

const SHORT: Record<Layer, string> = { static: 'Static analysis', tests: 'Tests', formal: 'Formal', runtime: 'Runtime', evals: 'Evals' };

function Result({ result }: { result: GateResult }) {
  return (
    <details className="text-xs" data-testid="gate-result">
      <summary className="flex cursor-pointer items-center gap-1">
        {result.passed ? <Check size={12} className="text-emerald-600" /> : <X size={12} className="text-red-600" />}
        {result.passed ? 'Passes' : `Fails (exit ${result.exitCode})`} in {(result.ms / 1000).toFixed(1)}s
      </summary>
      {result.output.trim() && <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-muted p-2">{result.output.slice(-1500)}</pre>}
    </details>
  );
}

export function GatesSettings() {
  const repos = useApi<Repo[]>('/repos', { interval: false }).data?.filter(r => !r.hidden) ?? [];
  const current = useCurrentRepo();
  const [picked, setPicked] = useState(() => new URLSearchParams(location.search).get('repo') ?? '');
  const repoId = (repos.some(r => r.id === picked) && picked) || (repos.some(r => r.id === current) ? current : repos[0]?.id) || '';
  const found = useApi<{ gates: Gate[]; layers: Record<Layer, string> }>(`/gates?repoId=${repoId}`, { enabled: !!repoId });
  const suggestions = useApi<Suggestion[]>(`/gates/suggest/${repoId}`, { enabled: !!repoId, interval: false });
  const runs = useApi<GateRun[]>(`/gates/runs?repoId=${repoId}`, { enabled: !!repoId });
  const [name, setName] = useState('');
  const [layer, setLayer] = useState<Layer>('static');
  const [command, setCommand] = useState('');
  const [tried, setTried] = useState<Record<string, GateResult>>({});
  const add = useSend<{ name: string; layer: Layer; command: string }>(g => ['/gates', 'POST', { ...g, repoId }]);
  const remove = useSend<string>(id => [`/gates/${id}`, 'DELETE']);
  const tryIt = useSend<string, GateResult>(id => [`/gates/${id}/try`, 'POST']);
  const learned = useApi<{ sessions: number; commands: Seen[]; touched: Touched[] }>(`/gates/learn/${repoId}`, { enabled: !!repoId, interval: false });
  const principles = useSlots().rail.some(r => r.id === 'principles');
  const protect = useSend<string>(file => ['/principles', 'POST', { kind: 'protect', pattern: file, text: 'It decides what passes. A change to it is a person’s call, not an agent’s.' }]);
  const [guarded, setGuarded] = useState<string[]>([]);
  const gates = found.data?.gates ?? [];
  const layers = found.data?.layers;
  if (!repos.length) return <Empty>Add a repository first. Gates are the checks its code already has.</Empty>;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        The checks this code already has, run by a command rather than judged by a model. Every change a Bot makes is run through them in its own copy; what fails is sent back with the
        output, and what still fails is held back instead of offered to you. Agents are told these before they start, so they run them while they work.
      </p>
      {repos.length > 1 && (
        <Labeled label="Repository">
          <select className={field} value={repoId} onChange={e => setPicked(e.target.value)} data-testid="gates-repo">
            {repos.map(r => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </Labeled>
      )}
      {found.data && gates.length === 0 && <Empty>No gates yet. Until there are, a Bot’s change reaches you with nothing but its own word that it works.</Empty>}
      {gates.length > 0 && (
      <Card className="divide-y divide-border !p-0">
      {gates.map(g => (
        <div key={g.id} className="space-y-1 px-4 py-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-sm font-medium">
                {g.name}
                <span className="rounded-full border border-border px-1.5 text-[11px] font-normal text-muted-foreground">{SHORT[g.layer]}</span>
              </p>
              <p className="break-words text-xs text-muted-foreground">
                <code>{g.command}</code>
              </p>
            </div>
            <div className="flex shrink-0 gap-1">
              <Button size="sm" variant="ghost" disabled={tryIt.isPending && tryIt.variables === g.id} onClick={() => tryIt.mutate(g.id, { onSuccess: r => setTried(t => ({ ...t, [g.id]: r })) })} data-testid="gate-try">
                {tryIt.isPending && tryIt.variables === g.id ? 'Running…' : 'Try it now'}
              </Button>
              <AskFirst size="sm" variant="ghost" ask={`Stop gating on ${g.name}? Changes stop being checked by it.`} yes="Stop" onYes={() => remove.mutate(g.id)}>
                Remove
              </AskFirst>
            </div>
          </div>
          {tried[g.id] && <Result result={tried[g.id]!} />}
        </div>
      ))}
      </Card>
      )}
      <Problem error={tryIt.error ?? remove.error} />
      {(suggestions.data?.length ?? 0) > 0 && (
        <Card className="space-y-2">
          <p className="text-sm font-medium">Found in this repository</p>
          <p className="text-xs text-muted-foreground">Pick the ones you trust and that run in minutes. A slow or flaky gate trains everyone to ignore it.</p>
          {suggestions.data!.map(s => (
            <div key={s.command} className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm">
                  {s.name} <code className="text-xs">{s.command}</code>
                </p>
                <p className="text-xs text-muted-foreground">From {s.from}</p>
              </div>
              <Button size="sm" onClick={() => add.mutate(s, { onSuccess: () => void suggestions.refetch() })} data-testid="gate-suggestion-add">
                Gate on it
              </Button>
            </div>
          ))}
        </Card>
      )}
      {repoId && <MutationGates repoId={repoId} />}
      {learned.data && (learned.data.commands.length > 0 || learned.data.touched.length > 0) && (
        <Card className="space-y-2">
          <p className="text-sm font-medium">Seen in agents’ work</p>
          <p className="text-xs text-muted-foreground">Read from what agents did in the last {learned.data.sessions} sessions here, without a model. Guardrails worth adding come from watching where they go wrong.</p>
          {learned.data.commands.map(c => (
            <div key={c.command} className="flex items-center justify-between gap-3" data-testid="gate-learned">
              <p className="min-w-0 text-sm">
                Agents ran <code className="text-xs">{c.command}</code> themselves in {c.sessions} sessions. Make it a gate, so every change is held to it?
              </p>
              <Button size="sm" onClick={() => add.mutate({ name: c.name, layer: c.layer, command: c.command }, { onSuccess: () => void learned.refetch() })}>
                Gate on it
              </Button>
            </div>
          ))}
          {learned.data.touched.map(t => (
            <div key={t.file} className="flex items-center justify-between gap-3">
              <p className="min-w-0 text-sm">
                Agents changed <code className="text-xs">{t.file}</code> in {t.sessions} {t.sessions === 1 ? 'session' : 'sessions'}. It decides what passes.
              </p>
              {principles &&
                (guarded.includes(t.file) ? (
                  <span className="shrink-0 text-xs text-muted-foreground">Protected</span>
                ) : (
                  <AskFirst size="sm" ask={`Hold back any change to ${t.file} from merging until a person changes it?`} yes="Protect it" onYes={() => protect.mutate(t.file, { onSuccess: () => setGuarded(g => [...g, t.file]) })}>
                    Protect it
                  </AskFirst>
                ))}
            </div>
          ))}
          <Problem error={protect.error} />
        </Card>
      )}
      <Card className="space-y-2">
        <Labeled label="Name">
          <input className={field} value={name} onChange={e => setName(e.target.value)} placeholder="Import boundaries" data-testid="gate-name" />
        </Labeled>
        <Labeled label="Kind of check">
          <select className={field} value={layer} onChange={e => setLayer(e.target.value as Layer)}>
            {layers &&
              Object.entries(layers).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
          </select>
        </Labeled>
        <Labeled label="Command (exit 0 passes)">
          <input className={field} value={command} onChange={e => setCommand(e.target.value)} placeholder="npx depcruise src" data-testid="gate-command" />
        </Labeled>
        <Problem error={add.error} />
        <Button variant="primary" size="sm" disabled={!command.trim() || add.isPending} onClick={() => add.mutate({ name, layer, command }, { onSuccess: () => (setName(''), setCommand('')) })} data-testid="gate-add">
          Add gate
        </Button>
        <p className="text-xs text-muted-foreground">
          An agent could weaken a check to get it green. Add a Protect rule in Principles for the files your gates read, such as lint and test config, so such a change is not merged.
        </p>
      </Card>
      {(runs.data?.length ?? 0) > 0 && (
        <div className="space-y-1">
          <p className="text-sm font-medium">Recent changes</p>
          {runs.data!.slice(0, 10).map(r => (
            <p key={r.id} className="flex items-center gap-1 text-xs text-muted-foreground">
              {r.passed ? <Check size={12} className="text-emerald-600" /> : <X size={12} className="text-red-600" />}
              {r.passed ? 'Passed' : `Held back: ${r.results.filter(x => !x.passed).map(x => x.name).join(', ')}`}
              {r.revisions > 0 && ` after ${r.revisions} sent back`} · {ago(r.createdAt)}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
