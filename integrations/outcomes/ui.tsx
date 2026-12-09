/**
 * What happened to changes since a rule was written, against before: plain counts beside the rule,
 * and a compact card on Overview. It shows evidence and how much of it there is; the person decides
 * what to keep, change or put to an eval.
 */
import { Card } from '@goalkeeper/sdk/ui';
import { useApi } from '@goalkeeper/sdk/web';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { Link } from 'react-router';
import type { Call, Count, Metric, Subject } from './api.ts';
import { called, ENOUGH } from './tally.ts';

export { called };

const pct = (c: Count) => (c.n ? Math.round((c.k / c.n) * 100) : 0);
const of = (c: Count) => (c.n ? `${c.k} of ${c.n}` : 'none');

const CALLED: Record<Call, string> = {
  more: 'more often since',
  less: 'less often since',
  same: 'no clear difference',
  thin: `too few to tell (${ENOUGH} needed on each side)`,
};

const NOT_FAIR = 'Before and after is not a fair test: other things changed over the same time. An eval runs the same tasks with and without it.';

function Bar({ count, strong }: { count: Count; strong?: boolean }) {
  return (
    <span className="inline-flex h-1.5 w-16 overflow-hidden rounded-full bg-muted align-middle" aria-hidden>
      <i className="block h-full" style={{ width: `${pct(count)}%`, background: strong ? 'var(--gk-o-since, #257de0)' : 'var(--gk-o-before, #a3a3a3)' }} />
    </span>
  );
}

function Mark({ call }: { call: Call }) {
  if (call === 'more') return <ArrowUp size={12} className="text-emerald-700 dark:text-emerald-400" aria-label="more often" />;
  if (call === 'less') return <ArrowDown size={12} className="text-red-700 dark:text-red-400" aria-label="less often" />;
  return null;
}

function MetricRow({ m }: { m: Metric }) {
  return (
    <tr className="border-t border-border/60 tabular-nums" data-testid="outcome-metric">
      <td className="py-1 pr-3">{m.label}</td>
      <td className="whitespace-nowrap py-1 pr-3 text-muted-foreground" title={`Before it was written: ${of(m.before)}`}>
        <Bar count={m.before} /> {of(m.before)}
      </td>
      <td className="whitespace-nowrap py-1 pr-3" title={`Since: ${of(m.after)}`}>
        <Bar count={m.after} strong /> {of(m.after)}
      </td>
      <td className={`py-1 ${m.call === 'thin' || m.call === 'same' ? 'text-muted-foreground' : ''}`}>
        <span className="inline-flex items-center gap-0.5">
          <Mark call={m.call} /> {CALLED[m.call]}
        </span>
      </td>
    </tr>
  );
}

/** Under a rule where it is edited: what happened to changes since it was written. Nothing when the integration is off. */
export function RuleOutcome({ kind, id, open }: { kind: Subject['kind']; id: string; open?: boolean }) {
  const found = useApi<Subject[]>('/outcomes', { interval: 60_000 });
  const s = found.data?.find(x => x.kind === kind && x.id === id);
  if (!s) return null;
  const since = kind === 'brief' ? 'this brief' : 'it was written';
  return (
    <details className="basis-full text-xs" open={open} data-testid="rule-outcome">
      <summary className="cursor-pointer text-muted-foreground hover:text-foreground">{headline(s, since)}</summary>
      {s.metrics.length > 0 && (
        <div className="mt-1 space-y-1">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[30rem]">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1 text-left font-normal">Outcome</th>
                  <th className="py-1 text-left font-normal">Before</th>
                  <th className="py-1 text-left font-normal">Since</th>
                  <th className="py-1 text-left font-normal" />
                </tr>
              </thead>
              <tbody>
                {s.metrics.map(m => (
                  <MetricRow key={m.id} m={m} />
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-muted-foreground">{NOT_FAIR}</p>
        </div>
      )}
    </details>
  );
}

function headline(s: Subject, since: string) {
  const { after, before } = s.changes;
  if (!after && !before) return 'No changes recorded yet to compare.';
  const called = s.metrics.filter(m => m.call === 'more' || m.call === 'less');
  const counts = `${after} ${after === 1 ? 'change' : 'changes'} since ${since}, ${before} before`;
  if (called.length) return `${counts}: ${called.map(m => `${m.label.toLowerCase()} ${m.call === 'more' ? 'more' : 'less'} often`).join(', ')}`;
  if (s.metrics.some(m => m.call === 'same')) return `${counts}: no clear difference`;
  return `${counts}: too few to tell yet`;
}

const KIND = { principle: 'Principle', taste: 'Your taste', brief: 'Bot brief' } as const;

export function OutcomesCard({ subjects }: { subjects: Subject[] }) {
  const rows = called(subjects);
  // One line per rule, its clearest difference first.
  const shown = [...new Set(rows.map(r => r.s))].map(s => ({ s, ms: rows.filter(r => r.s === s).map(r => r.m) }));
  const thin = subjects.filter(s => s.metrics.length && s.metrics.every(m => m.call === 'thin')).length;
  const same = subjects.filter(s => s.metrics.some(m => m.call === 'same') && !s.metrics.some(m => m.call === 'more' || m.call === 'less')).length;
  return (
    <div data-testid="overview-outcomes"><Card className="space-y-2">
      <h2 className="text-sm font-medium">What changed after your rules</h2>
      <p className="text-xs text-muted-foreground">
        Changes made since each principle, taste line or Bot brief was written, against those before it: plain counts, with at least {ENOUGH} on each side before a
        difference is named. {NOT_FAIR}
      </p>
      {shown.length > 0 && (
        <ul className="space-y-1.5 text-sm">
          {shown.slice(0, 6).map(({ s, ms }) => (
            <li key={`${s.kind}-${s.id}`} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 tabular-nums" data-testid="overview-outcome">
              <span className="rounded bg-muted px-1.5 text-xs text-muted-foreground">{KIND[s.kind]}</span>
              <Link to={s.to} className="max-w-80 truncate hover:underline" title={s.text}>
                {s.text}
              </Link>
              {ms.map(m => (
                <span key={m.id} className="inline-flex items-center gap-1 text-xs">
                  <Mark call={m.call} /> {m.label.toLowerCase()} {of(m.before)} before, {of(m.after)} since
                </span>
              ))}
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">
        {shown.length === 0 && 'No rule shows a clear difference yet. '}
        {same > 0 && `${same} ${same === 1 ? 'rule shows' : 'rules show'} no clear difference. `}
        {thin > 0 && `${thin} ${thin === 1 ? 'rule has' : 'rules have'} too few changes to tell yet.`}
      </p>
    </Card></div>
  );
}
