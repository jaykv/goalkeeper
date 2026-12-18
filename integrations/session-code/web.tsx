import type { Session } from '@goalkeeper/sdk';
import { Button, Empty, field, Problem } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi, useSend } from '@goalkeeper/sdk/web';
import { useEffect, useRef, useState } from 'react';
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
  // A second, deliberate click decides, in a small panel under the button so the header stays put.
  const [asking, setAsking] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!asking) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setAsking(false);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setAsking(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', key);
    return () => (document.removeEventListener('mousedown', away), document.removeEventListener('keydown', key));
  }, [asking]);
  if (!session.hasChanges || session.status === 'working') return null;
  if (merge.isSuccess) {
    return (
      <Button size="sm" disabled>
        {remote ? 'Pushed' : 'Merged'}
      </Button>
    );
  }
  const failed = gates.data && !gates.data.passed;
  return (
    <span ref={box} className="relative">
      <Problem error={merge.error} />
      <Button
        size="sm"
        aria-expanded={asking}
        onClick={() => {
          if (asking) return setAsking(false);
          setAsking(true);
          gates.mutate();
        }}
      >
        {remote ? 'Push branch' : 'Merge'}
      </Button>
      {asking && (
        <div role="dialog" aria-label={remote ? 'Push this branch' : 'Merge this change'} className="gk-pop absolute right-0 top-full z-30 mt-1.5 w-80 space-y-3 rounded-xl border border-border bg-card p-3 text-left shadow-lg">
          <p className="text-sm font-medium">{remote ? `Push ${session.branch}?` : 'Merge into your checked-out branch?'}</p>
          <p className="text-xs text-muted-foreground" data-testid="merge-gates">
            {gates.isPending ? 'Running the gates on this change…' : gates.data?.gates ? `Gates ${gates.data.summary}.` : 'No gates set for this repository.'}
          </p>
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>
              Cancel
            </Button>
            <Button size="sm" variant={failed ? 'ghost' : 'primary'} autoFocus={!failed} disabled={merge.isPending || gates.isPending} onClick={() => merge.mutate(undefined, { onSettled: () => setAsking(false) })}>
              {failed ? (remote ? 'Push anyway' : 'Merge anyway') : remote ? 'Push' : 'Merge'}
            </Button>
          </div>
        </div>
      )}
    </span>
  );
}

export default defineWebIntegration({
  sessionTabs: [{ id: 'code', label: 'Code', order: 3, Component: Code }],
  sessionActions: [{ id: 'merge', Component: Merge }],
});
