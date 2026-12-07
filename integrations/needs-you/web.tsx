/** Needs you: the one place a person checks. Its page loads when opened; the counts show everywhere. */
import { waitingNow } from '@goalkeeper/sdk';
import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';
import { Inbox } from 'lucide-react';
import { useEffect } from 'react';
import { NavLink } from 'react-router';
import { useDecisions } from './decisions.ts';

const NeedsYou = lazyPart(() => import('./Pages.tsx'), 'NeedsYou');

/** The app icon with an amber dot, for a tab or dock that has something waiting. */
const BADGED = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#191919"/><path d="M14 46V22a4 4 0 0 1 4-4h28a4 4 0 0 1 4 4v24" fill="none" stroke="#efefef" stroke-width="4" stroke-linecap="round"/><circle cx="32" cy="44" r="6" fill="#338ced"/><circle cx="50" cy="14" r="12" fill="#fbb315" stroke="#191919" stroke-width="4"/></svg>',
)}`;

/** The count on the rail icon, so it shows even with the list column hidden. */
function RailBadge() {
  const decisions = useDecisions();
  const count = decisions.data?.filter(d => waitingNow(d)).length ?? 0;
  if (!count) return null;
  return (
    <span className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-amber-500 px-1 text-[10px] font-semibold tabular-nums text-black" aria-label={`${count} waiting`}>
      {count > 99 ? '99+' : count}
    </span>
  );
}

function PanelLink() {
  const decisions = useDecisions();
  const count = decisions.data?.filter(d => waitingNow(d)).length ?? 0;
  // The browser tab shows the count, so it can be seen from another tab.
  useEffect(() => {
    document.title = count ? `(${count}) goalkeeper` : 'goalkeeper';
    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (icon) icon.href = count ? BADGED : '/icon.svg';
  }, [count]);
  return (
    <NavLink to="/needs-you" className={({ isActive }) => `flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm transition-colors ${isActive ? 'bg-muted' : 'hover:bg-card'}`}>
      <Inbox size={14} /> Needs you
      {count > 0 && <span className="ml-auto rounded-full bg-foreground px-1.5 text-xs tabular-nums text-background">{count}</span>}
    </NavLink>
  );
}

export default defineWebIntegration({
  rail: [{ id: 'needs-you', label: 'Needs you', icon: Inbox, to: '/needs-you', order: 0.2, badge: RailBadge }],
  routes: [{ path: '/needs-you', element: <NeedsYou /> }],
  panel: [{ id: 'needs-you', order: 1, Component: PanelLink }],
});
