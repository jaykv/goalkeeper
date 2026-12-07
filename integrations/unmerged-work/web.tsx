import { defineWebIntegration, useApi } from '@goalkeeper/sdk/web';
import { Link } from 'react-router';

/** Under a finished session with unmerged changes: where they are, and when they come to Needs you. */
function WhereItWaits({ sessionId }: { sessionId: string }) {
  const state = useApi<{ at?: number; waiting?: string }>(`/unmerged-work/${sessionId}`, { interval: 5_000 });
  if (!state.data || (!state.data.at && !state.data.waiting)) return null;
  return (
    <p className="text-xs text-muted-foreground" data-testid="unmerged-note">
      {state.data.waiting ? (
        <>
          Its changes are still on their own branch. The review is waiting in{' '}
          <Link className="underline" to="/needs-you">
            Needs you
          </Link>
          .
        </>
      ) : (
        <>
          Its changes are on their own branch, not in your code yet. Merge them from the top when you are ready; left alone, a review
          comes to Needs you at {new Date(state.data.at!).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.
        </>
      )}
    </p>
  );
}

export default defineWebIntegration({ chatBlocks: [{ id: 'unmerged-work', Component: WhereItWaits }] });
