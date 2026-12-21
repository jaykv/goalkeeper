import { Empty } from '@goalkeeper/sdk/ui';
import type { SessionEvent } from '@goalkeeper/sdk';
import { useSend, useSlots } from '@goalkeeper/sdk/web';
import { ArrowDown, LoaderCircle } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { LiveItem } from './api.ts';
import { Composer } from './Composer.tsx';
import { Event, Happening, Ticking } from './Events.tsx';
import { useSession } from './follow.ts';

const agentOf = (event: SessionEvent) => ('agent' in event ? event.agent : undefined);
const isRow = (event: SessionEvent) => event.type === 'step' && !/^(Compacted|Retried|Fell back)$/.test(event.verb);

/** Runs of steps sit together on one line down the side, so the words stand out from the work. */
function groupSteps(events: { event: SessionEvent; index: number }[]) {
  const groups: { start: number; steps: boolean; events: typeof events }[] = [];
  for (const one of events) {
    const last = groups.at(-1);
    const row = isRow(one.event);
    if (row && last?.steps) last.events.push(one);
    else groups.push({ start: one.index, steps: row, events: [one] });
  }
  return groups;
}

export function Chat({ sessionId, placeholder }: { sessionId: string; placeholder: string }) {
  const { chatBlocks } = useSlots();
  const session = useSession(sessionId);
  const send = useSend<string>(text => [`/sessions/${sessionId}/messages`, 'POST', { text }]);
  const stop = useSend<void>(() => [`/sessions/${sessionId}/stop`]);
  const restore = useSend<number>(eventIndex => [`/sessions/${sessionId}/restore`, 'POST', { eventIndex }]);
  const end = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  // Follow new words only while the reader is at the bottom; scrolling up to read stays put.
  const following = useRef(true);
  // Scrolled up to read: a button back to the newest, marked when something arrived meanwhile.
  const [behind, setBehind] = useState<false | number>(false);
  const count = session.data?.events.length;
  useEffect(() => {
    following.current = true;
    setBehind(false);
  }, [sessionId]);
  // Braces: scrollIntoView returns a promise in some browsers, which React would take for a cleanup.
  useEffect(() => {
    if (following.current) end.current?.scrollIntoView({ block: 'end' });
  }, [count, sessionId, session.data?.live]);

  if (!session.data)
    return session.error ? (
      <p className="p-4 text-sm text-muted-foreground">{session.error.message}</p>
    ) : (
      <div className="mx-auto w-full max-w-2xl p-4">
        <Empty>Loading…</Empty>
      </div>
    );
  const working = session.data.status === 'working';
  const lastAsked = session.data.events.findLastIndex(e => e.type === 'user');
  // Each change to the plan is the whole plan again: only where a turn left it is worth a place.
  const lastPlan = session.data.events.findLastIndex(e => e.type === 'step' && e.verb === 'Planned');
  const stalePlan = (index: number) => {
    const rest = session.data!.events.slice(index + 1);
    const next = rest.findIndex(e => e.type === 'step' && e.verb === 'Planned');
    return next >= 0 && !rest.slice(0, next).some(e => e.type === 'user');
  };
  // What a helper said and did belongs under the step that handed it the work, while that step is known.
  const all = session.data.events.map((event, index) => ({ event, index }));
  const steps = new Set([...session.data.events.flatMap(e => (e.type === 'step' && e.id ? [e.id] : [])), ...session.data.live.map(i => i.id)]);
  const under = (id: string | undefined) => all.filter(({ event, index }) => (steps.has(agentOf(event) ?? '') ? agentOf(event) : undefined) === id && !(event.type === 'step' && event.verb === 'Planned' && stalePlan(index)));
  const liveUnder = (id: string | undefined) => session.data!.live.filter(i => (steps.has(i.agent ?? '') ? i.agent : undefined) === id);
  const helped = (id: string | undefined): ReactNode => {
    if (!id) return undefined;
    const [kept, now] = [under(id), liveUnder(id)];
    if (!kept.length && !now.length) return undefined;
    return (
      <>
        {kept.map(({ event, index }) => (
          <Event key={index} event={event} inside={event.type === 'step' ? helped(event.id) : undefined} />
        ))}
        {now.map(item => (
          <Happening key={item.id} item={item} inside={helped(item.id)} />
        ))}
      </>
    );
  };
  const asked = session.data.events.findLast(e => e.type === 'user')?.at ?? session.data.createdAt;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto"
        onScroll={e => {
          const el = e.currentTarget;
          following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          setBehind(b => (following.current ? false : b === false ? (count ?? 0) : b));
        }}
      >
        <div className="mx-auto max-w-2xl space-y-3 p-4">
          {groupSteps(under(undefined)).map(({ start, steps: rows, events }) => {
            if (rows)
              return (
                <div key={start} className="space-y-0.5 border-l-2 border-border pl-3">
                  {events.map(({ event, index }) => (
                    <Event key={index} event={event} latestPlan={index === lastPlan} inside={event.type === 'step' ? helped(event.id) : undefined} />
                  ))}
                </div>
              );
            const { event } = events[0]!;
            const checkpoint = event.type === 'user' && !!event.checkpoint && !working;
            return (
              <Event
                key={start}
                event={event}
                onRestore={checkpoint ? () => restore.mutate(start) : undefined}
                onRetry={
                  session.data!.status === 'failed' && event.type === 'error' && start === session.data!.events.length - 1 && lastAsked >= 0
                    ? () => send.mutate((session.data!.events[lastAsked] as { text: string }).text)
                    : undefined
                }
                // Only your last message: put the files back to before it, then send the new words.
                onEdit={checkpoint && start === lastAsked ? text => restore.mutate(start, { onSuccess: () => send.mutate(text) }) : undefined}
              />
            );
          })}
          {liveUnder(undefined).map((item: LiveItem) => (
            <Happening key={item.id} item={item} inside={helped(item.id)} />
          ))}
          {chatBlocks.map(({ id, Component }) => (
            <Component key={id} sessionId={sessionId} />
          ))}
          {/* A running step says for itself what is happening and for how long. */}
          {working && !session.data.live.length && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle size={14} className="shrink-0 animate-spin" />
              <span className="min-w-0 truncate">
                {session.data.paused ? 'Waiting for you' : 'Working'} <Ticking since={asked} className="" />
                {/* What it is doing this moment, so a long wait reads as progress. */}
                {!session.data.paused && session.data.activity && !/^working$/i.test(session.data.activity) && <span className="text-muted-foreground/80"> · {session.data.activity}</span>}
              </span>
            </p>
          )}
          <div ref={end} />
        </div>
      </div>
      {behind !== false && (
        <button
          className="gk-pop absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground shadow-md hover:text-foreground"
          onClick={() => ((following.current = true), setBehind(false), end.current?.scrollIntoView({ block: 'end', behavior: 'smooth' }))}
        >
          <ArrowDown size={12} />
          {(count ?? 0) > behind ? 'New since you scrolled up' : working ? 'Back to what it is doing' : 'Back to the latest'}
        </button>
      )}
      </div>
      <div className="gk-corner-aware mx-auto w-full max-w-2xl p-3">
        {!!session.data.queued?.length && <Waiting sessionId={sessionId} queued={session.data.queued} working={working} />}
        <Composer
          placeholder={placeholder}
          queues
          autoFocus
          busy={working}
          error={send.error ?? stop.error ?? restore.error}
          onSend={(text, _mode, done) => send.mutate(text, { onSuccess: done })}
          onStop={() => stop.mutate()}
          commandScope={{ sessionId }}
        />
      </div>
    </div>
  );
}

/** Messages written while the agent works, docked on the composer until they reach it. */
function Waiting({ sessionId, queued, working }: { sessionId: string; queued: { id: string; text: string }[]; working: boolean }) {
  const take = useSend<string>(id => [`/sessions/${sessionId}/queued/${id}`, 'DELETE']);
  return (
    <div role="region" aria-label="Waiting to reach the agent" className="-mb-2 space-y-1 rounded-t-xl border border-b-0 border-border bg-muted/50 px-3 pb-4 pt-2">
      <p className="text-xs text-muted-foreground">
        {working ? 'Waiting for its next step, or for this turn to end' : 'Sending now'}
      </p>
      {queued.map(q => (
        <div key={q.id} className="flex items-start gap-2 text-sm">
          <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{q.text}</span>
          <button className="shrink-0 text-xs text-muted-foreground underline hover:text-foreground" onClick={() => take.mutate(q.id)}>
            Take back
          </button>
        </div>
      ))}
    </div>
  );
}
