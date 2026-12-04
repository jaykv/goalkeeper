import type { Session } from '@goalkeeper/sdk';
import { Button, Problem } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useSend } from '@goalkeeper/sdk/web';

function PullRequest({ session }: { session: Session }) {
  const open = useSend<void, { url: string }>(() => [`/sessions/${session.id}/pull-request`]);
  if (!session.hasChanges || session.status === 'working') return null;
  if (open.data) {
    return (
      <a className="text-xs underline" href={open.data.url} target="_blank" rel="noreferrer">
        Pull request
      </a>
    );
  }
  return (
    <>
      <Problem error={open.error} />
      <Button
        size="sm"
        variant="ghost"
        disabled={open.isPending}
        onClick={() => confirm(`Push ${session.branch} to origin and open a pull request?`) && open.mutate()}
      >
        Open PR
      </Button>
    </>
  );
}

export default defineWebIntegration({ sessionActions: [{ id: 'pull-request', Component: PullRequest }] });
