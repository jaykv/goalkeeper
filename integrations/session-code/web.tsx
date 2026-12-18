import type { Session } from '@goalkeeper/sdk';
import { Button, Empty, field, Problem } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi, useSend } from '@goalkeeper/sdk/web';
import { useEffect, useState } from 'react';
import type { Repo } from '../repos/api.ts';

// Added and removed lines tinted across the full width, file headers firm, the rest quiet: as on Runs.
const colour = (line: string) =>
  line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ')
    ? 'font-medium text-foreground'
    : line.startsWith('+')
      ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-400'
      : line.startsWith('-')
        ? 'bg-red-500/10 text-red-700 dark:text-red-400'
        : line.startsWith('@@')
          ? 'text-sky-700 dark:text-sky-400'
          : 'text-muted-foreground';

function Code({ session }: { session: Session }) {
  const [file, setFile] = useState('');
  const diff = useApi<{ diff: string; branch: string }>(`/sessions/${session.id}/diff`);
  const files = useApi<string[]>(`/sessions/${session.id}/files`, { interval: 10_000 });
  const content = useApi<{ content: string }>(`/sessions/${session.id}/file?path=${encodeURIComponent(file)}`, { enabled: !!file });
  return (
    <div className="space-y-2">
      <select className={field} value={file} onChange={e => setFile(e.target.value)} aria-label="File">
        <option value="">Changes on {diff.data?.branch ?? session.branch}</option>
        {files.data?.map(f => (
          <option key={f} value={f}>
            {f}
          </option>
        ))}
      </select>
      {file ? (
        <>
          <Problem error={content.error} />
          <pre className="overflow-auto rounded-lg bg-card p-3 text-xs">{content.data?.content}</pre>
        </>
      ) : diff.data?.diff ? (
        <pre className="overflow-auto rounded-lg bg-card p-3 text-xs">
          {diff.data.diff.split('\n').map((line, i) => (
            <div key={i} className={colour(line)}>
              {line || ' '}
            </div>
          ))}
        </pre>
      ) : (
        <Empty>No changes yet.</Empty>
      )}
    </div>
  );
}

interface GateCheck {
  gates: number;
  passed: boolean;
  summary?: string;
}

function Merge({ session }: { session: Session }) {
  const remote = !!useApi<Repo[]>('/repos').data?.find(r => r.id === session.repoId)?.url;
  const merge = useSend<void>(() => [`/sessions/${session.id}/merge`]);
  // The repository's gates, run on this change before the person decides; off or none: nothing shown.
  const gates = useSend<void, GateCheck>(() => [`/gates/session/${session.id}`]);
  // A second, deliberate click decides; the question backs off on its own if left.
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!asking || gates.isPending) return;
    const timer = setTimeout(() => setAsking(false), gates.data && !gates.data.passed ? 20000 : 6000);
    return () => clearTimeout(timer);
  }, [asking, gates.isPending, gates.data]);
  if (!session.hasChanges || session.status === 'working') return null;
  if (merge.isSuccess) {
    return (
      <Button size="sm" disabled>
        {remote ? 'Pushed' : 'Merged'}
      </Button>
    );
  }
  if (asking) {
    const failed = gates.data && !gates.data.passed;
    return (
      <>
        <span className="text-xs text-muted-foreground" data-testid="merge-gates">
          {gates.isPending
            ? 'Running the gates on this change…'
            : gates.data?.gates
              ? `Gates ${gates.data.summary}. `
              : ''}
          {!gates.isPending && (remote ? `Push ${session.branch}?` : `Merge into your checked-out branch?`)}
        </span>
        <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>
          Cancel
        </Button>
        <Button size="sm" variant={failed ? 'ghost' : 'primary'} autoFocus={!failed} disabled={merge.isPending || gates.isPending} onClick={() => merge.mutate(undefined, { onSettled: () => setAsking(false) })}>
          {failed ? (remote ? 'Push anyway' : 'Merge anyway') : remote ? 'Push' : 'Merge'}
        </Button>
      </>
    );
  }
  return (
    <>
      <Problem error={merge.error} />
      <Button
        size="sm"
        onClick={() => {
          setAsking(true);
          gates.mutate();
        }}
      >
        {remote ? 'Push branch' : 'Merge'}
      </Button>
    </>
  );
}

export default defineWebIntegration({
  sessionTabs: [{ id: 'code', label: 'Code', order: 3, Component: Code }],
  sessionActions: [{ id: 'merge', Component: Merge }],
});
