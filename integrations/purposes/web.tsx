import type { Session } from '@goalkeeper/sdk';
import { defineWebIntegration, lazyPart, useApi } from '@goalkeeper/sdk/web';
import { Link } from 'react-router';
import { JOBS } from './api.ts';

const WhoDoesWhat = lazyPart(() => import('./Pages.tsx'), 'WhoDoesWhat');

/** Which agent and model a session runs on, for which job, and who chose them. */
function Chosen({ sessionId }: { sessionId?: string }) {
  const session = useApi<Session>(`/sessions/${sessionId}`, { interval: false, enabled: !!sessionId }).data;
  const runners = useApi<{ id: string; label: string; models?: { id: string; label: string }[] }[]>('/runners', { interval: false });
  if (!session) return null;
  const runner = runners.data?.find(r => r.id === session.runner);
  const model = runner?.models?.find(m => m.id === session.model)?.label;
  const job = JOBS.find(j => j.id === session.purpose)?.label;
  const by = session.chosenBy;
  const title = `${runner?.label ?? session.runner}${model ? `, ${model}` : ''}${job ? ` for ${job.toLowerCase()}` : ''}${by ? `. Chosen by: ${by}` : ''}`;
  return (
    <Link
      to="/settings/who-does-what"
      title={title}
      className="max-w-32 shrink-0 truncate rounded-md px-1.5 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
    >
      {/* The model is enough to place it; the job and who chose it are a hover away. */}
      {model ?? runner?.label ?? session.runner}
    </Link>
  );
}

export default defineWebIntegration({
  settings: [{ id: 'who-does-what', label: 'Who does what', group: 'Agents', order: 1.4, Component: WhoDoesWhat }],
  composerActions: [{ id: 'chosen', Component: Chosen }],
});
