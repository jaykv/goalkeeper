import type { Session } from '@goalkeeper/sdk';
import { field } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi } from '@goalkeeper/sdk/web';
import { useState } from 'react';
import type { Repo } from '../repos/api.ts';

const web = (url: string) => (/^https?:\/\//.test(url) ? url : '');

function Browser({ session }: { session: Session }) {
  const repos = useApi<Repo[]>('/repos');
  const [typed, setTyped] = useState<string>();
  const [shown, setShown] = useState<string>();
  const preview = repos.data?.find(r => r.id === session.repoId)?.previewUrl ?? '';
  const url = web(shown ?? preview);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <input
        className={field}
        aria-label="Address"
        placeholder="http://localhost:3000"
        value={typed ?? preview}
        onChange={e => setTyped(e.target.value)}
        onKeyDown={e => e.key === 'Enter' && setShown(e.currentTarget.value)}
      />
      {url ? (
        // A preview of your own dev server. It cannot navigate or read this page.
        <iframe title="Preview" src={url} sandbox="allow-scripts allow-forms allow-same-origin" className="min-h-0 flex-1 rounded-lg border border-border bg-white" />
      ) : (
        <p className="text-sm text-muted-foreground">Type the address of the running app, or set a preview URL on the repository.</p>
      )}
    </div>
  );
}

export default defineWebIntegration({ sessionTabs: [{ id: 'browser', label: 'Browser', order: 4, Component: Browser }] });
