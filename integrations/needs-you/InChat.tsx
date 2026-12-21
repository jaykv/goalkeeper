/** What a session is waiting on you for, answered in its own chat, the same card as in Needs you. */
import { waitingNow } from '@goalkeeper/sdk';
import { Inbox } from 'lucide-react';
import { useDecisions } from './decisions.ts';
import { DecisionCard } from './DecisionStack.tsx';

export function InChat({ sessionId }: { sessionId: string }) {
  const decisions = useDecisions();
  // What it is stuck on before what it reports.
  const waiting = (decisions.data?.filter(d => d.sessionId === sessionId && waitingNow(d)) ?? []).sort((a, b) => Number(a.kind === 'read') - Number(b.kind === 'read'));
  const first = waiting[0];
  if (!first) return null;
  return (
    <section aria-label="Waiting on you" className="gk-arrive space-y-2 rounded-xl border border-amber-500/50 bg-card p-4" data-testid="in-chat-decision">
      <p className="flex items-center gap-2 text-xs font-medium text-amber-800 dark:text-amber-300">
        <Inbox size={13} aria-hidden /> Waiting on you
        {waiting.length > 1 && <span className="font-normal text-muted-foreground">· {waiting.length - 1} more after this</span>}
      </p>
      <DecisionCard key={first.id} decision={first} inSession />
    </section>
  );
}
