/**
 * The first run: a code host, a repository, a model with somewhere to fall back to, and something
 * that runs by itself. The guide's page loads when opened; only its nudge and progress run everywhere.
 */
import { defineWebIntegration, lazyPart, useSend } from '@goalkeeper/sdk/web';
import { Rocket, X } from 'lucide-react';
import { useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { SEEN, STEPS, useOnboarding } from './steps.ts';

const GetStarted = lazyPart(() => import('./Pages.tsx'), 'GetStarted');
const Reopen = lazyPart(() => import('./Pages.tsx'), 'Reopen');

/** The first visit to a server with nothing set up goes to the guide, once a browser session. */
function FirstRun() {
  const onboarding = useOnboarding(false);
  const location = useLocation();
  const navigate = useNavigate();
  const data = onboarding.data;
  useEffect(() => {
    if (!data?.fresh || data.dismissed || location.pathname !== '/' || sessionStorage.getItem(SEEN)) return;
    sessionStorage.setItem(SEEN, '1');
    navigate('/get-started', { replace: true });
  }, [data, location.pathname, navigate]);
  return null;
}

/** In the list column until every step is done or the guide is closed. */
function Progress() {
  const onboarding = useOnboarding();
  const dismiss = useSend<void>(() => ['/onboarding', 'POST', { dismissed: true }]);
  const location = useLocation();
  const data = onboarding.data;
  if (!data || data.complete || data.dismissed || location.pathname === '/get-started') return null;
  const done = data.steps.filter(s => s.done).length;
  const next = data.steps.find(s => !s.done && !s.skipped);
  return (
    <div className="group relative mt-2 rounded-xl border border-border bg-card p-2.5">
      <Link to="/get-started" className="block space-y-1.5">
        <span className="flex items-center gap-1.5 text-sm font-medium">
          <Rocket size={14} /> Get started
          <span className="ml-auto text-xs font-normal tabular-nums text-muted-foreground">
            {done}/{data.steps.length}
          </span>
        </span>
        <span className="block h-1 overflow-hidden rounded-full bg-muted">
          <span className="block h-full rounded-full bg-green-600 dark:bg-green-500" style={{ width: `${(done / data.steps.length) * 100}%` }} />
        </span>
        {next && <span className="block truncate text-xs text-muted-foreground">Next: {STEPS[next.id].title.toLowerCase()}</span>}
      </Link>
      <button
        aria-label="Hide the guide"
        title="Hide (it stays under Settings → Get started)"
        className="absolute right-1 top-1 hidden rounded p-0.5 text-muted-foreground hover:bg-muted group-hover:block"
        onClick={() => dismiss.mutate()}
      >
        <X size={12} />
      </button>
    </div>
  );
}

export default defineWebIntegration({
  routes: [{ path: '/get-started', element: <GetStarted /> }],
  overlays: [{ id: 'first-run', Component: FirstRun }],
  panel: [{ id: 'get-started', order: 1.5, Component: Progress }],
  settings: [{ id: 'get-started', label: 'Get started', group: 'You', order: 8.5, Component: Reopen }],
});
