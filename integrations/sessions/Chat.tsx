import type { Session, SessionEvent } from '@goalkeeper/sdk';
import { useApi, useSend, useSlots } from '@goalkeeper/sdk/web';
import { MarkdownRenderer } from '@mastra/playground-ui/components/MarkdownRenderer';
import { LoaderCircle, RotateCcw } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Composer } from './Composer.tsx';

export type SessionDetail = Session & { events: SessionEvent[]; partial: string };

/** A Bot ends its turn with a plan for the machine; what it did with it shows beside the chat. */
const withoutPlan = (text: string) => text.replace(/```json\s*\{[\s\S]*?"delegate"[\s\S]*?```\s*$/, '').trim();

function Event({ event, onRestore }: { event: SessionEvent; onRestore?: () => void }) {
  if (event.type === 'user') {
    return (
      <div className="group ml-auto flex max-w-[85%] items-center gap-2">
        {onRestore && (
          <button
            className="shrink-0 text-muted-foreground opacity-0 focus:opacity-100 group-hover:opacity-100"
            aria-label="Restore files to before this message"
            title="Restore files to before this message"
            onClick={onRestore}
          >
            <RotateCcw size={14} />
          </button>
        )}
        <div className="whitespace-pre-wrap rounded-2xl bg-muted px-4 py-2.5 text-sm" data-testid="user-message">
          {event.text}
        </div>
      </div>
    );
  }
  if (event.type === 'text') return <div className="text-sm"><MarkdownRenderer>{withoutPlan(event.text)}</MarkdownRenderer></div>;
  if (event.type === 'error') return <p className="text-sm text-red-700 dark:text-red-400">{event.text}</p>;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer list-none truncate">
        <span className="text-muted-foreground">{event.verb}</span> {event.target}
      </summary>
      {event.output && <pre className="mt-1 max-h-60 overflow-auto rounded-lg bg-card p-2 text-xs">{event.output}</pre>}
    </details>
  );
}

const elapsed = (since: number) => {
  const seconds = Math.max(0, Math.round((Date.now() - since) / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
};

export function Chat({ sessionId, placeholder }: { sessionId: string; placeholder: string }) {
  const { chatBlocks } = useSlots();
  const session = useApi<SessionDetail>(`/sessions/${sessionId}`, {
    // Fast while words are arriving.
    interval: 300,
  });
  const send = useSend<string>(text => [`/sessions/${sessionId}/messages`, 'POST', { text }]);
  const stop = useSend<void>(() => [`/sessions/${sessionId}/stop`]);
  const restore = useSend<number>(eventIndex => [`/sessions/${sessionId}/restore`, 'POST', { eventIndex }]);
  const end = useRef<HTMLDivElement>(null);
  const count = session.data?.events.length;
  // Braces: scrollIntoView returns a promise in some browsers, which React would take for a cleanup.
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [count, sessionId, session.data?.partial]);

  if (!session.data) return <p className="p-4 text-sm text-muted-foreground">{session.error?.message ?? 'Loading…'}</p>;
  const working = session.data.status === 'working';
  const asked = session.data.events.findLast(e => e.type === 'user')?.at ?? session.data.createdAt;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl space-y-3 p-4">
          {session.data.events.map((event, i) => (
            <Event
              key={i}
              event={event}
              onRestore={
                event.type === 'user' && event.checkpoint && !working
                  ? () => confirm('Put the files back to before this message? Later changes are discarded.') && restore.mutate(i)
                  : undefined
              }
            />
          ))}
          {session.data.partial && (
            <div className="text-sm">
              <MarkdownRenderer>{session.data.partial.split('```json')[0]!}</MarkdownRenderer>
            </div>
          )}
          {chatBlocks.map(({ id, Component }) => (
            <Component key={id} sessionId={sessionId} />
          ))}
          {working && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle size={14} className="animate-spin" /> Working for {elapsed(asked)}
            </p>
          )}
          <div ref={end} />
        </div>
      </div>
      <div className="mx-auto w-full max-w-2xl p-3">
        <Composer
          placeholder={placeholder}
          busy={working}
          error={send.error ?? stop.error ?? restore.error}
          onSend={(text, _mode, done) => send.mutate(text, { onSuccess: done })}
          onStop={() => stop.mutate()}
        />
      </div>
    </div>
  );
}
