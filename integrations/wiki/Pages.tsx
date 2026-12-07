import type { Session } from '@goalkeeper/sdk';
import { ago, Button, Empty, field, Page, Problem, Markdown } from '@goalkeeper/sdk/ui';
import { useApi, useSend } from '@goalkeeper/sdk/web';
import { BookOpen } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { Repo } from '../repos/api.ts';
import type { Wiki } from './server.ts';

export function WikiPage() {
  const repos = useApi<Repo[]>('/repos');
  const [picked, setPicked] = useState('');
  const [page, setPage] = useState(0);
  const repoId = picked || repos.data?.[0]?.id || '';
  const wiki = useApi<Wiki>(`/wiki/${repoId}`, { enabled: !!repoId });
  const generate = useSend<void>(() => [`/wiki/${repoId}`]);
  const current = wiki.data?.pages[page] ?? wiki.data?.pages[0];
  // While a rewrite runs, the pages shown are the last version: say so, and don't start a second one.
  const writer = useApi<Session>(`/sessions/${wiki.data?.sessionId}`, { enabled: !!wiki.data?.sessionId });
  const writing = generate.isPending || writer.data?.status === 'working';
  return (
    <Page
      title="Wiki"
      actions={
        repos.data?.length === 0 ? undefined : <>
          <select className={field} value={repoId} onChange={e => (setPicked(e.target.value), setPage(0))} aria-label="Repository">
            {repos.data?.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
          {wiki.data?.sessionId && (
            <Link className="whitespace-nowrap text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground" to={`/sessions/${wiki.data.sessionId}`}>
              {writing ? 'Writing now' : wiki.data.generatedAt ? `Written ${ago(wiki.data.generatedAt)}` : 'How it was written'}
            </Link>
          )}
          <Button size="sm" disabled={!repoId || writing} onClick={() => generate.mutate()}>
            {writing ? 'Writing…' : current ? 'Write it again' : 'Generate'}
          </Button>
        </>
      }
    >
      <Problem error={generate.error} />
      {current ? (
        <div className="flex gap-6">
          <nav className="w-48 shrink-0 space-y-1">
            {wiki.data!.pages.map((p, i) => (
              <button
                key={i}
                aria-current={p === current ? 'page' : undefined}
                className={`block w-full rounded-md px-2 py-1 text-left text-sm ${p === current ? 'bg-muted' : 'hover:bg-muted/60'}`}
                onClick={() => setPage(i)}
              >
                {p.title}
              </button>
            ))}
          </nav>
          <article className="min-w-0 max-w-2xl flex-1 text-sm">
            {writing && <p className="mb-3 rounded-lg bg-card px-2 py-1.5 text-xs text-muted-foreground">Being written again from the code. This is the last version until it finishes.</p>}
            <h2 className="mb-3 text-xl">{current.title}</h2>
            <Markdown>{current.body}</Markdown>
          </article>
        </div>
      ) : repos.data?.length === 0 ? (
        <Empty action={<Button size="sm" variant="primary" render={<Link to="/settings/repos" />}>Add a repository</Button>}>The wiki is written from a repository's code. Add one first.</Empty>
      ) : (
        <Empty action={<Button size="sm" variant="primary" disabled={!repoId || generate.isPending} onClick={() => generate.mutate()}>Generate the wiki</Button>}>No wiki yet. Generating one starts a session that reads the repository.</Empty>
      )}
    </Page>
  );
}
