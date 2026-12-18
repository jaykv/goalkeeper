import type { Session } from '@goalkeeper/sdk';
import { Button, Problem } from '@goalkeeper/sdk/ui';
import { useApi, useSend } from '@goalkeeper/sdk/web';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import type { BotView } from './Avatar.tsx';

/** Hands what a person and an agent worked out in a session to a Bot, to carry out on its own. */
export function HandOff({ session }: { session: Session }) {
  const navigate = useNavigate();
  const bots = useApi<BotView[]>('/bots', { interval: false }).data?.filter(b => b.repoId === session.repoId) ?? [];
  const [open, setOpen] = useState(false);
  const send = useSend<string, Session>(id => [`/bots/${id}/hand-off`, 'POST', { sessionId: session.id }]);
  const box = useRef<HTMLSpanElement>(null);
  // Closes like any menu: a click elsewhere or Escape.
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', key);
    return () => (document.removeEventListener('mousedown', away), document.removeEventListener('keydown', key));
  }, [open]);
  if (session.botId || session.hidden || session.status === 'working' || !bots.length) return null;
  return (
    <span ref={box} className="relative">
      <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(o => !o)} title="Send the plan you worked out here to a Bot to carry out" data-testid="hand-off">
        Hand to a Bot
      </Button>
      {open && (
        <div role="dialog" aria-label="Hand to a Bot" className="gk-pop absolute right-0 z-30 mt-1.5 w-60 space-y-1 rounded-xl border border-border bg-card p-1 shadow-lg">
          <p className="px-2 py-1 text-xs text-muted-foreground">It carries out the last reply here. Its changes still pass the gates and wait for you.</p>
          {bots.map(b => (
            <button
              key={b.id}
              type="button"
              className="block w-full rounded px-2 py-1 text-left text-sm hover:bg-muted disabled:opacity-50"
              disabled={b.status === 'Working' || send.isPending}
              onClick={() => send.mutate(b.id, { onSuccess: s => (setOpen(false), navigate(`/sessions/${s.id}`)) })}
            >
              {b.name}
              {b.status === 'Working' && <span className="text-xs text-muted-foreground"> · working</span>}
            </button>
          ))}
          <Problem error={send.error} />
        </div>
      )}
    </span>
  );
}
