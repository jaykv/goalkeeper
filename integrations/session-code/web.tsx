import type { Session } from '@goalkeeper/sdk';
import { Button, Empty, field, Problem } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi, useSend } from '@goalkeeper/sdk/web';
import { useState } from 'react';
import type { Repo } from '../repos/api.ts';

const colour = (line: string) =>
  line.startsWith('+') ? 'text-green-800 dark:text-green-400' : line.startsWith('-') ? 'text-red-700 dark:text-red-400' : line.startsWith('@@') ? 'text-blue-700 dark:text-blue-400' : '';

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

function Merge({ session }: { session: Session }) {
  const remote = !!useApi<Repo[]>('/repos').data?.find(r => r.id === session.repoId)?.url;
  const merge = useSend<void>(() => [`/sessions/${session.id}/merge`]);
  if (!session.hasChanges || session.status === 'working') return null;
  return (
    <>
      <Problem error={merge.error} />
      <Button
        size="sm"
        disabled={merge.isPending || merge.isSuccess}
        onClick={() => confirm(remote ? `Push ${session.branch} to the repository?` : `Merge ${session.branch} into your checked-out branch?`) && merge.mutate()}
      >
        {remote ? (merge.isSuccess ? 'Pushed' : 'Push branch') : merge.isSuccess ? 'Merged' : 'Merge'}
      </Button>
    </>
  );
}

export default defineWebIntegration({
  sessionTabs: [{ id: 'code', label: 'Code', order: 3, Component: Code }],
  sessionActions: [{ id: 'merge', Component: Merge }],
});
