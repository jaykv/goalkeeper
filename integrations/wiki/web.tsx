import { Button, Empty, field, Page, Problem } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi, useSend } from '@goalkeeper/sdk/web';
import { MarkdownRenderer } from '@mastra/playground-ui/components/MarkdownRenderer';
import { BookOpen } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { Repo } from '../repos/api.ts';
import type { Wiki } from './server.ts';

function WikiPage() {
  const repos = useApi<Repo[]>('/repos');
  const [picked, setPicked] = useState('');
  const [page, setPage] = useState(0);
  const repoId = picked || repos.data?.[0]?.id || '';
  const wiki = useApi<Wiki>(`/wiki/${repoId}`, { enabled: !!repoId });
  const generate = useSend<void>(() => [`/wiki/${repoId}`]);
  const current = wiki.data?.pages[page] ?? wiki.data?.pages[0];
  return (
    <Page
      title="Wiki"
      actions={
        repos.data?.length === 0 ? undefined : <>
          <select className={field} value={repoId} onChange={e => (setPicked(e.target.value), setPage(0))} aria-label="Repository">
            {repos.data?.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
          {wiki.data?.sessionId && <Link className="text-xs underline" to={`/sessions/${wiki.data.sessionId}`}>Session</Link>}
          <Button size="sm" disabled={!repoId} onClick={() => generate.mutate()}>{current ? 'Regenerate' : 'Generate'}</Button>
        </>
      }
    >
      <Problem error={generate.error} />
      {current ? (
        <div className="flex gap-6">
          <nav className="w-48 shrink-0 space-y-1">
            {wiki.data!.pages.map((p, i) => (
              <button key={i} className={`block w-full rounded-md px-2 py-1 text-left text-sm ${p === current ? 'bg-muted' : ''}`} onClick={() => setPage(i)}>
                {p.title}
              </button>
            ))}
          </nav>
          <article className="min-w-0 max-w-2xl flex-1 text-sm">
            <h2 className="mb-3 text-xl">{current.title}</h2>
            <MarkdownRenderer>{current.body}</MarkdownRenderer>
          </article>
        </div>
      ) : repos.data?.length === 0 ? (
        <Empty action={<Button size="sm" variant="primary" render={<Link to="/settings/repos" />}>Add a repository</Button>}>The wiki is written from a repository's code. Add one first.</Empty>
      ) : (
        <Empty>No wiki yet. Generating one starts a session that reads the repository.</Empty>
      )}
    </Page>
  );
}

export default defineWebIntegration({
  rail: [{ id: 'wiki', label: 'Wiki', icon: BookOpen, to: '/wiki', order: 5 }],
  routes: [{ path: '/wiki', element: <WikiPage /> }],
});
