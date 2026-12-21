/** One decision at a time, ready to make. */
import type { Decision } from '@goalkeeper/sdk';
import { ago, Button, Card, Empty, field, Problem, Markdown, say } from '@goalkeeper/sdk/ui';
import { api, useSend, useSlots } from '@goalkeeper/sdk/web';
import { useQueryClient } from '@tanstack/react-query';
import { AlarmClock, ChevronDown, ChevronUp } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';

/** The next `hour` o'clock, at least `days` days on. */
const at = (days: number, hour: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(hour, 0, 0, 0);
  return d.getTime();
};
const LATER = [
  { label: 'In an hour', at: () => Date.now() + 3_600_000 },
  { label: 'Tomorrow morning', at: () => at(1, 9) },
  { label: 'Next week', at: () => at(((8 - new Date().getDay()) % 7) || 7, 9) },
];

/** `keys`: where one card has the page to itself, s opens snoozing and o opens its session. */
/** `inSession`: drawn in its own session's chat, so it does not offer to open it. */
export function DecisionCard({ decision, keys = false, holding, inSession = false }: { decision: Decision; keys?: boolean; holding?: { text: string; to: string }; inSession?: boolean }) {
  const navigate = useNavigate();
  const preferred = decision.options?.find(o => o.recommended)?.id ?? decision.options?.[0]?.id ?? '';
  const [choice, setChoice] = useState(preferred);
  const [other, setOther] = useState('');
  const resolve = useSend<string>(resolution => [`/decisions/${decision.id}`, 'POST', { resolution }]);
  const answer = choice === '' ? other.trim() : choice;
  const queries = useQueryClient();
  const snooze = useSend<number>(until => [`/decisions/${decision.id}/snooze`, 'POST', { until }]);
  // The card goes once snoozed, so what happened, and the way back, is said at the foot of the screen.
  const putOff = (until: number) =>
    void snooze.mutateAsync(until).then(
      () =>
        say(`“${decision.title.slice(0, 48)}” comes back ${new Date(until).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`, {
          undo: () => void api(`/decisions/${decision.id}/snooze`, 'POST', { until: 0 }).then(() => queries.invalidateQueries()),
        }),
      () => undefined,
    );
  // A report you'd only skim can start a Needs you rule, filled in from this one: you see what it would catch and decide.
  const rules = useSlots().settings.some(s => s.id === 'needs-you-rules');
  const likeThis =
    decision.kind === 'read' && rules
      ? `/settings/needs-you-rules?${new URLSearchParams({
          name: decision.title.slice(0, 60),
          from: decision.botId ? 'bot' : decision.evidence?.some(e => e.label === 'Workflow') || / stopped at /.test(decision.title) ? 'workflow' : 'any',
          includes: decision.title,
        })}`
      : undefined;
  const [later, setLater] = useState(false);
  const actions = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!keys) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || t.closest('input, textarea, select, [contenteditable]')) return;
      // Enter only moves focus to the answer, so a second, deliberate Enter is what decides.
      if (e.key === 'Enter' && !t.closest('button, a, summary')) {
        const answer = actions.current?.querySelector<HTMLButtonElement>('button:last-child');
        if (answer) (e.preventDefault(), answer.focus());
      } else if (e.key === 's') (e.preventDefault(), setLater(l => !l));
      else if (e.key === 'o' && decision.sessionId) (e.preventDefault(), navigate(`/sessions/${decision.sessionId}`));
      else if (later && ['1', '2', '3'].includes(e.key)) (e.preventDefault(), putOff(LATER[Number(e.key) - 1]!.at()));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [keys, decision.id, later]);
  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-base font-medium">{decision.title}</h3>
        <p className="text-xs text-muted-foreground">{ago(decision.createdAt)}</p>
        {holding && (
          <Link to={holding.to} className="mt-1 flex items-center gap-1.5 text-xs text-amber-800 hover:underline dark:text-amber-300" data-testid="holding">
            <i className="size-1.5 shrink-0 animate-pulse rounded-full bg-amber-500" aria-hidden />
            {holding.text}
          </Link>
        )}
      </div>
      <Detail key={decision.id} text={decision.detail} />
      {decision.evidence.length > 0 && (
        <dl className="space-y-1 rounded-lg border border-border p-2 text-xs">
          {decision.evidence.map((e, i) => (
            <div key={i} className="flex gap-2">
              <dt className="w-20 shrink-0 text-muted-foreground">{e.label}</dt>
              <dd className="min-w-0 break-words">{e.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {decision.sessionId && !inSession && (
        <Link className="text-xs underline underline-offset-2 hover:text-foreground" to={`/sessions/${decision.sessionId}`}>
          Open the session
        </Link>
      )}
      {decision.sessionId && keys && !inSession && (
        <kbd className="ml-1.5 hidden font-mono text-[10px] text-muted-foreground md:inline">o</kbd>
      )}
      {decision.kind === 'choose' && (
        <fieldset className="space-y-1 text-sm">
          {decision.options?.map(option => (
            <label key={option.id} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 transition-colors ${choice === option.id ? 'border-foreground/40 bg-muted' : 'border-border hover:bg-muted/50'}`}>
              <input type="radio" name={decision.id} checked={choice === option.id} onChange={() => setChoice(option.id)} />
              {option.label}
              {option.recommended && <span className="ml-auto shrink-0 text-xs text-muted-foreground">Recommended</span>}
            </label>
          ))}
          <label className="flex items-center gap-2 rounded-lg border border-border px-3 py-2">
            <input type="radio" name={decision.id} aria-label="Answer in your own words" checked={choice === ''} onChange={() => setChoice('')} />
            <input className={field} placeholder="Other" aria-label="Other answer" value={other} onFocus={() => setChoice('')} onChange={e => setOther(e.target.value)} />
          </label>
        </fieldset>
      )}
      <Problem error={resolve.error ?? snooze.error} />
      {later && (
        <div className="flex flex-wrap items-center justify-end gap-1 text-xs" role="group" aria-label="Snooze until">
          <span className="text-muted-foreground">Bring it back</span>
          {LATER.map((l, i) => (
            <button key={l.label} className="rounded-full border border-border px-2 py-1 hover:bg-muted" onClick={() => putOff(l.at())}>
              {l.label}
              {keys && <kbd className="ml-1.5 hidden font-mono text-[10px] text-muted-foreground md:inline">{i + 1}</kbd>}
            </button>
          ))}
        </div>
      )}
      <div ref={actions} className="flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="ghost" className="mr-auto" aria-expanded={later} onClick={() => setLater(!later)} data-testid="snooze">
          <AlarmClock size={14} /> Later{keys && <kbd className="ml-1 hidden font-mono text-[10px] text-muted-foreground md:inline">s</kbd>}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => resolve.mutate('dismiss')}>
          Dismiss
        </Button>
        {decision.kind === 'approve' && (
          <Button size="sm" variant="primary" disabled={resolve.isPending} onClick={() => resolve.mutate('approve')}>
            {decision.action?.type === 'merge' ? 'Approve and merge' : decision.action?.type === 'push' ? 'Approve and push branch' : 'Approve'}
          </Button>
        )}
        {decision.kind === 'choose' && (
          <Button size="sm" variant="primary" disabled={!answer} onClick={() => resolve.mutate(answer)}>
            Confirm
          </Button>
        )}
        {likeThis && (
          <Link to={likeThis} className="self-center text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground">
            File reports like this away
          </Link>
        )}
        {decision.kind === 'read' && (
          <Button size="sm" variant="primary" onClick={() => resolve.mutate('ack')}>
            Got it
          </Button>
        )}
      </div>
    </div>
  );
}

export function DecisionStack({ decisions }: { decisions: Decision[] }) {
  const [index, setIndex] = useState(0);
  // Reports wait behind anything that blocks work.
  const open = decisions.filter(d => d.status === 'open').sort((a, b) => Number(a.kind === 'read') - Number(b.kind === 'read'));
  if (!open.length) return <Empty>Nothing needs you.</Empty>;
  const at = Math.min(index, open.length - 1);
  return (
    <Card className="space-y-3">
      <div className="flex items-center justify-between text-sm">
        <span>
          <b>Needs you</b> <span className="text-muted-foreground">{at + 1}/{open.length}</span>
        </span>
        <span className="flex gap-1">
          <button aria-label="Previous" disabled={at === 0} className="disabled:opacity-30" onClick={() => setIndex(at - 1)}>
            <ChevronUp size={16} />
          </button>
          <button aria-label="Next" disabled={at === open.length - 1} className="disabled:opacity-30" onClick={() => setIndex(at + 1)}>
            <ChevronDown size={16} />
          </button>
        </span>
      </div>
      <DecisionCard key={open[at]!.id} decision={open[at]!} />
    </Card>
  );
}

/** Long detail folds to a few lines with a fade and Show all, so nothing is cut off without a sign. */
function Detail({ text }: { text: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [all, setAll] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (el) setLong(el.scrollHeight > el.clientHeight + 4);
  }, [text]);
  return (
    <div className="text-sm">
      <div ref={box} className={`relative ${all ? '' : 'max-h-52 overflow-hidden'}`}>
        <Markdown>{text}</Markdown>
        {long && !all && <div className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-card to-transparent" aria-hidden />}
      </div>
      {long && (
        <button type="button" className="mt-1 text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={() => setAll(a => !a)} aria-expanded={all}>
          {all ? 'Show less' : 'Show all'}
        </button>
      )}
    </div>
  );
}
