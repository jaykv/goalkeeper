import type { Session } from '@goalkeeper/sdk';
import { Button, field, Problem } from '@goalkeeper/sdk/ui';
import { api, defineWebIntegration, useApi, useSend } from '@goalkeeper/sdk/web';
import { lazy, Suspense, useState } from 'react';

// The editor is large, so it loads when first opened.
const CodeEditor = lazy(() => import('./CodeEditor.tsx'));

function Editor({ session }: { session: Session }) {
  const files = useApi<string[]>(`/sessions/${session.id}/files`, { interval: 10_000 });
  const [open, setOpen] = useState<{ path: string; saved: string; text: string }>();
  const [problem, setProblem] = useState<Error>();
  const save = useSend<{ path: string; text: string }>(({ path, text }) => [
    `/sessions/${session.id}/edit`,
    'POST',
    { path, content: text },
  ]);
  const load = async (path: string) => {
    if (open && open.text !== open.saved && !confirm('Discard your unsaved edit?')) return;
    setProblem(undefined);
    try {
      const { content } = await api<{ content: string }>(`/sessions/${session.id}/edit?path=${encodeURIComponent(path)}`);
      setOpen({ path, saved: content, text: content });
    } catch (error) {
      setProblem(error as Error);
    }
  };
  const dirty = !!open && open.text !== open.saved;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex gap-2">
        <select className={field} value={open?.path ?? ''} onChange={e => void load(e.target.value)} aria-label="File to edit">
          <option value="" disabled>
            Open a file
          </option>
          {files.data?.map(f => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
        {open && (
          <Button
            size="sm"
            disabled={!dirty || session.status === 'working'}
            onClick={() => save.mutate(open, { onSuccess: () => setOpen({ ...open, saved: open.text }) })}
          >
            Save
          </Button>
        )}
      </div>
      <Problem error={problem ?? save.error} />
      {!open && files.data && (
        <p className="text-sm text-muted-foreground">
          {files.data.length === 0
            ? 'This session has no files yet.'
            : `Pick one of its ${files.data.length} files to read or change it. Saving commits your edit to this session's branch.`}
        </p>
      )}
      {open && (
        <Suspense fallback={null}>
          <CodeEditor key={open.path} path={open.path} value={open.text} onChange={text => setOpen(o => o && { ...o, text })} />
        </Suspense>
      )}
    </div>
  );
}

export default defineWebIntegration({ sessionTabs: [{ id: 'editor', label: 'Editor', order: 3.5, Component: Editor }] });
