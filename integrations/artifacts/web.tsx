import type { Session } from '@goalkeeper/sdk';
import { ago, Button, Card, Empty, field, Page } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi, useInProject, useSend } from '@goalkeeper/sdk/web';
import { FileText } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';

interface Summary {
  id: string;
  title: string;
  sessionId: string;
  projectId?: string;
  versions: number;
  at: number;
}

function download(title: string, page: string) {
  const url = URL.createObjectURL(new Blob([page], { type: 'text/html' }));
  Object.assign(document.createElement('a'), { href: url, download: `${title.replace(/[^\w.-]+/g, '-')}.html` }).click();
  URL.revokeObjectURL(url);
}

/** An empty sandbox: the page can neither run scripts nor reach this app. */
function Viewer({ id }: { id: string }) {
  const [version, setVersion] = useState(0);
  const artifact = useApi<Summary & { page: string }>(`/artifacts/${id}${version ? `?version=${version}` : ''}`, { interval: 3000 });
  const remove = useSend<void>(() => [`/artifacts/${id}`, 'DELETE']);
  const navigate = useNavigate();
  if (!artifact.data) return <Empty>{artifact.error?.message ?? 'Loading…'}</Empty>;
  const { title, page, versions, sessionId } = artifact.data;
  return (
    <div className="flex h-full min-h-80 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">{title}</span>
        {versions > 1 && (
          <select className={`${field} w-auto`} value={version} onChange={e => setVersion(Number(e.target.value))} aria-label="Version">
            <option value={0}>Latest</option>
            {Array.from({ length: versions }, (_, i) => (
              <option key={i} value={i + 1}>
                Version {i + 1}
              </option>
            ))}
          </select>
        )}
        <Link className="text-xs underline" to={`/sessions/${sessionId}`}>
          Made here
        </Link>
        <span className="flex-1" />
        <Button size="sm" onClick={() => download(title, page)}>
          Download
        </Button>
        <Button size="sm" variant="ghost" onClick={() => confirm(`Delete ${title}?`) && remove.mutate(undefined, { onSuccess: () => navigate('/artifacts') })}>
          Delete
        </Button>
      </div>
      <iframe title={title} sandbox="" srcDoc={page} className="min-h-0 flex-1 rounded-lg border border-border bg-white" />
    </div>
  );
}

function List({ items }: { items: Summary[] }) {
  return (
    <>
      {items.map(a => (
        <Link key={a.id} to={`/artifacts/${a.id}`}>
          <Card className="mb-2">
            <p className="text-sm font-medium">{a.title}</p>
            <p className="text-xs text-muted-foreground">
              {ago(a.at)}
              {a.versions > 1 && ` · ${a.versions} versions`}
            </p>
          </Card>
        </Link>
      ))}
    </>
  );
}

function Artifacts() {
  const { id } = useParams();
  const found = useApi<Summary[]>('/artifacts');
  const inProject = useInProject();
  const items = inProject(found.data ?? []);
  return (
    <Page title="Artifacts" actions={id ? <Link className="text-xs underline" to="/artifacts">All</Link> : undefined}>
      {id ? (
        <Viewer key={id} id={id} />
      ) : (
        <div className="mx-auto max-w-2xl">
          {found.data && items.length === 0 && <Empty>Ask an agent for a report or a brief and it appears here.</Empty>}
          <List items={items} />
        </div>
      )}
    </Page>
  );
}

function SessionArtifacts({ session }: { session: Session }) {
  const found = useApi<Summary[]>('/artifacts');
  const items = (found.data ?? []).filter(a => a.sessionId === session.id);
  return items.length ? <List items={items} /> : <Empty>This session has published nothing.</Empty>;
}

export default defineWebIntegration({
  rail: [{ id: 'artifacts', label: 'Artifacts', icon: FileText, to: '/artifacts', order: 4.5 }],
  routes: [
    { path: '/artifacts', element: <Artifacts /> },
    { path: '/artifacts/:id', element: <Artifacts /> },
  ],
  sessionTabs: [{ id: 'artifacts', label: 'Artifacts', order: 5, Component: SessionArtifacts }],
});
