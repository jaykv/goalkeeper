import type { Session } from '@goalkeeper/sdk';
import { defineWebIntegration, lazyPart, useApi } from '@goalkeeper/sdk/web';
import { Link } from 'react-router';
import { JOBS } from './api.ts';

const WhoDoesWhat = lazyPart(() => import('./Pages.tsx'), 'WhoDoesWhat');

/** Which agent and model a session runs on, for which job, and who chose them. */
function Chosen({ session }: { session: Session }) {
  const runners = useApi<{ id: string; label: string; models?: { id: string; label: string }[] }[]>('/runners', { interval: false });
  const runner = runners.data?.find(r => r.id === session.runner);
  const model = runner?.models?.find(m => m.id === session.model)?.label;
  const job = JOBS.find(j => j.id === session.purpose)?.label;
  const what = [model ?? runner?.label ?? session.runner, job].filter(Boolean).join(' · ');
  const by = session.chosenBy;
  const title = `${runner?.label ?? session.runner}${model ? `, ${model}` : ''}${job ? ` for ${job.toLowerCase()}` : ''}${by ? `. Chosen by: ${by}` : ''}`;
  return (
    <Link
      to="/settings/who-does-what"
      title={title}
      className="hidden max-w-64 shrink-0 truncate rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground hover:text-foreground md:inline"
    >
      {what}
      {by && <span className="opacity-70"> · {by === 'Default' ? 'default' : `chosen by ${by === 'You' ? 'you' : by}`}</span>}
    </Link>
  );
}

export default defineWebIntegration({
  settings: [{ id: 'who-does-what', label: 'Who does what', group: 'Agents', order: 1.4, Component: WhoDoesWhat }],
  sessionActions: [{ id: 'chosen', Component: Chosen }],
});
