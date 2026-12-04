import type { Session } from '@goalkeeper/sdk';
import { Button, Problem } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useSend } from '@goalkeeper/sdk/web';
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

export default defineWebIntegration({ sessionActions: [{ id: 'review', Component: ReviewButton }] });
