import type { Session } from '@goalkeeper/sdk';
import { Button, Problem } from '@goalkeeper/sdk/ui';
import { api, defineWebIntegration, useSend } from '@goalkeeper/sdk/web';
import { useNavigate } from 'react-router';

function ReviewButton({ session }: { session: Session }) {
  const navigate = useNavigate();
  const review = useSend<void, Session>(() => ['/reviews', 'POST', { sessionId: session.id }]);
  if (!session.hasChanges || session.status === 'working') return null;
  return (
    <>
      <Problem error={review.error} />
      <Button size="sm" variant="ghost" onClick={() => review.mutate(undefined, { onSuccess: s => navigate(`/sessions/${s.id}`) })}>
        Review
      </Button>
    </>
  );
}

export default defineWebIntegration({
  sessionActions: [{ id: 'review', Component: ReviewButton }],
  chatCommands: [
    {
      name: 'review',
      inSession: true,
      description: 'Another agent reads this session’s change and says whether it would merge it',
      async run({ sessionId, navigate }) {
        if (!sessionId) throw new Error('Open a session with changes to review it');
        const review = await api<Session>('/reviews', 'POST', { sessionId });
        navigate(`/sessions/${review.id}`);
      },
    },
  ],
});
