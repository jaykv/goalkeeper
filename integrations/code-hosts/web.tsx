/** Code hosts: the button that opens a pull or merge request, and settings that load when opened. */
import type { Session } from '@goalkeeper/sdk';
import { Button, Problem, AskFirst } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, lazyPart, useApi, useSend } from '@goalkeeper/sdk/web';
import { GitPullRequest } from 'lucide-react';
import type { ChangeWords, HostStatus } from './api.ts';

const CodeHostsSettings = lazyPart(() => import('./Pages.tsx'), 'CodeHostsSettings');

export interface HostInfo {
  id: string;
  name: string;
  change: ChangeWords;
  status: HostStatus;
}

interface Opened {
  url: string;
  number?: number;
}

/** "Open PR" on GitHub, "Open MR" on GitLab: whatever the repository's host calls it. */
function OpenChange({ session }: { session: Session }) {
  const info = useApi<{ host: Omit<HostInfo, 'status'> | null; opened: Opened | null }>(`/sessions/${session.id}/change-request`, { interval: 10_000 });
  const open = useSend<void, Opened>(() => [`/sessions/${session.id}/change-request`]);
  const host = info.data?.host;
  const done = open.data ?? info.data?.opened;
  if (done && host) {
    return (
      <a className="inline-flex items-center gap-1 text-xs underline" href={done.url} target="_blank" rel="noreferrer">
        <GitPullRequest size={12} />
        {host.change.short} {done.number ? `${host.change.ref}${done.number}` : ''}
      </a>
    );
  }
  if (!host || !session.hasChanges || session.status === 'working') return null;
  return (
    <>
      <Problem error={open.error} />
      <AskFirst
        size="sm"
        variant="ghost"
        title={`Push ${session.branch} and open a ${host.change.noun} on ${host.name}`}
        disabled={open.isPending}
        ask={`Push ${session.branch} to origin and open a ${host.change.noun} on ${host.name}?`}
        yes="Push and open"
        onYes={() => open.mutate()}
      >
        {open.isPending ? 'Opening…' : `Open ${host.change.short}`}
      </AskFirst>
    </>
  );
}

export default defineWebIntegration({
  sessionActions: [{ id: 'change-request', Component: OpenChange }],
  settings: [{ id: 'code-hosts', label: 'Code hosts', group: 'Code', order: 2, Component: CodeHostsSettings }],
});
