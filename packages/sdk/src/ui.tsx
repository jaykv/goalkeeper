/** Small pieces integrations share, on top of Mastra's components. */
import { Button } from '@mastra/playground-ui/components/Button';
import type { ReactNode } from 'react';

export const Page = ({ title, actions, children }: { title: ReactNode; actions?: ReactNode; children: ReactNode }) => (
  <>
    <header className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-x-3 border-b border-border px-4 py-1">
      <h1 className="flex min-w-0 items-center gap-2 truncate text-sm font-medium" data-testid="page-title">
        {title}
      </h1>
      <div className="flex min-w-0 max-w-full items-center gap-2">{actions}</div>
    </header>
    <div className="min-h-0 flex-1 overflow-auto p-4">{children}</div>
  </>
);

export const Card = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <div className={`rounded-xl border border-border bg-card p-4 ${className}`}>{children}</div>
);

/** What a place looks like with nothing in it yet: what will appear, and how to get there. */
export const Empty = ({ children, icon, action }: { children: ReactNode; icon?: ReactNode; action?: ReactNode }) =>
  children === 'Loading…' ? (
    <p className="py-8 text-center text-sm text-muted-foreground">{children}</p>
  ) : (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border px-6 py-10 text-center">
      {icon && <span className="text-muted-foreground">{icon}</span>}
      <p className="max-w-md text-sm text-muted-foreground">{children}</p>
      {action}
    </div>
  );

export const Problem = ({ error }: { error: Error | null | undefined }) =>
  error ? (
    <p role="alert" className="text-sm text-red-700 dark:text-red-400">
      {error.message}
    </p>
  ) : null;

export const field = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-foreground/40';

export const Labeled = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="block space-y-1">
    <span className="text-xs text-muted-foreground">{label}</span>
    {children}
  </label>
);

export const ago = (at: number) => {
  const minutes = Math.round((Date.now() - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
};

export { Button };
