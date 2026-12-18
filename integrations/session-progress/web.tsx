import type { Session } from '@goalkeeper/sdk';
import { Empty } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi } from '@goalkeeper/sdk/web';
import type { SessionDetail } from '../sessions/ui.tsx';

function Progress({ session }: { session: Session }) {
  const detail = useApi<SessionDetail>(`/sessions/${session.id}`);
  const steps = (detail.data?.events ?? []).flatMap(e => (e.type === 'step' ? [e] : []));
  if (!steps.length) return <Empty>No steps yet.</Empty>;
  return (
    <ol className="space-y-1 text-xs">
      {steps.map((step, i) => (
        <li key={i} className="flex gap-2">
          <span className="w-16 shrink-0 whitespace-nowrap tabular-nums text-muted-foreground">{new Date(step.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
          <span className="w-16 shrink-0 text-muted-foreground">{step.verb}</span>
          <span className="min-w-0 break-all font-mono">{step.target}</span>
        </li>
      ))}
    </ol>
  );
}

export default defineWebIntegration({ sessionTabs: [{ id: 'progress', label: 'Progress', order: 1, Component: Progress }] });
