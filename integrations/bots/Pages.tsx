import { every, type Bot, type Check, type Decision, type Project, type Session } from '@goalkeeper/sdk';
import { ago, Button, Card, Empty, field, Labeled, Page, Problem, Sections, AskFirst, Toggle } from '@goalkeeper/sdk/ui';
import { useApi, useInProject, useProject, useSend } from '@goalkeeper/sdk/web';
import { Bot as BotIcon, ClipboardPaste, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, NavLink, useNavigate, useParams } from 'react-router';
import { DecisionStack } from '../needs-you/ui.tsx';
import type { Repo } from '../repos/api.ts';
import { Chat, Composer } from '../sessions/ui.tsx';
import { ShareButton } from '../universes/ui.tsx';
import { Avatar, type BotView } from './Avatar.tsx';
import { TrustCard, trustLabel } from './Trust.tsx';
import { PagesCard } from './BotPages.tsx';




export function AllBots() {
  const found = useApi<BotView[]>('/bots');
  const inProject = useInProject();
  const bots = { data: found.data && inProject(found.data) };
  return (
    <Page
      title="Bots"
      actions={
        <>
          <Button variant="ghost" size="sm" render={<Link to="/share" />}><ClipboardPaste size={14} /> Paste a Bot</Button>
          <Button variant="primary" size="sm" render={<Link to="/bots/new" />}>New Bot</Button>
        </>
      }
    >
      {bots.data?.length === 0 && (
        <Empty icon={<BotIcon size={20} />} action={<Button size="sm" variant="primary" render={<Link to="/bots/new" />}><Plus size={14} /> New Bot</Button>}>
          Give a Bot a goal, not a backlog. It owns an outcome, such as "the service stays up", wakes on its own to work toward it, and asks you only when it must.
        </Empty>
      )}
      {bots.data?.length === 0 && <Starters />}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {bots.data?.map(bot => (
          <Link key={bot.id} to={`/bots/${bot.id}`}>
            <Card className="flex h-full flex-col gap-2 transition-colors hover:border-foreground/30">
              <div className="flex items-center gap-2">
                <Avatar id={bot.id} size={36} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{bot.name}</p>
                  <p className={`text-xs ${bot.status === 'Needs you' ? 'text-amber-800 dark:text-amber-400' : bot.status === 'Working' ? 'text-sky-700 dark:text-sky-400' : 'text-muted-foreground'}`}>
                    {bot.status}
                    {bot.needsYou > 0 && ` · ${bot.needsYou} for you`}
                  </p>
                </div>
              </div>
              <p className="line-clamp-3 flex-1 text-sm">{bot.goal}</p>
              <p className="border-t border-border pt-2 text-xs text-muted-foreground">
                {!bot.intervalMinutes ? 'Wakes when asked' : bot.paused ? `Paused (wakes ${every(bot.intervalMinutes)})` : `Wakes ${every(bot.intervalMinutes)}`}
                {' · '}
                {bot.lastWakeAt ? `woke ${ago(bot.lastWakeAt)}` : 'not woken yet'}
                {bot.metric && ' · measured'}
                {trustLabel(bot) && ` · ${trustLabel(bot)}`}
              </p>
            </Card>
          </Link>
        ))}
        {/* The next one is always one press away, where the eye ends up after the last. */}
        {!!bots.data?.length && (
          <Link
            to="/bots/new"
            className="flex min-h-36 flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-border p-4 text-center text-sm text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
          >
            <Plus size={18} />
            New Bot
            <span className="text-xs">Give it a goal; it finds the work</span>
          </Link>
        )}
      </div>
    </Page>
  );
}

interface Starter { id: string; kind: string; name: string; blurb: string; code: string; item: { intervalMinutes?: number } }

/** With no Bots yet: a few ready-made ones from the starter gallery, so the first Bot is a pick, not a blank page. */
function Starters() {
  const gallery = useApi<{ entries: Starter[] }>('/gallery');
  const shown = gallery.data?.entries.filter(e => e.kind === 'bots').slice(0, 4) ?? [];
  if (!shown.length) return null;
  return (
    <section className="mt-6 space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-medium">Or start from one of these</h2>
        <Link to="/gallery" className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground">All starters</Link>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {shown.map(e => (
          <Link key={e.id} to={`/share?from=gallery&code=${encodeURIComponent(e.code)}`} aria-label={`Look at ${e.name}`}>
            <Card className="h-full space-y-1 transition-colors hover:border-foreground/30">
              <p className="text-sm font-medium">{e.name}</p>
              <p className="text-xs text-muted-foreground">{e.blurb}</p>
              <p className="pt-1 text-xs text-muted-foreground">{e.item.intervalMinutes ? `Wakes ${every(e.item.intervalMinutes)}` : 'Wakes when asked'} · nothing is added until you look it over</p>
            </Card>
          </Link>
        ))}
      </div>
    </section>
  );
}

const med = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/**
 * The Bot's measure over time: where it started, then the median after each change. A filled dot
 * held (beat every run before), a hollow one did not. Hover for the runs; the table has them all.
 */
function MeasureHistory({ checks }: { checks: Check[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const done = checks.filter(c => c.samples.length && c.baseline.length).sort((a, b) => a.createdAt - b.createdAt);
  if (!done.length) return null;
  const points = [
    { value: med(done[0]!.baseline), label: 'Before', runs: done[0]!.baseline, verdict: 'start', at: done[0]!.createdAt },
    ...done.map(c => ({ value: med(c.samples), label: c.expectation, runs: c.samples, verdict: c.verdict, at: c.createdAt })),
  ];
  const W = 340, H = 120, L = 30, R = 10, T = 16, B = 18;
  const values = points.map(p => p.value);
  const lo = Math.min(...values), hi = Math.max(...values);
  const pad = hi === lo ? Math.max(1, Math.abs(hi) * 0.1) : (hi - lo) * 0.15;
  const y0 = lo - pad, y1 = hi + pad;
  // Round numbers on the axis: a 1, 2 or 5 step that gives about three lines.
  const raw = (y1 - y0) / 3;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map(m => m * mag).find(m => m >= raw)!;
  const ticks = Array.from({ length: 6 }, (_, i) => Math.ceil(y0 / step) * step + i * step).filter(v => v <= y1);
  const x = (i: number) => L + (points.length === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (points.length - 1));
  const y = (v: number) => T + (H - T - B) * (1 - (v - y0) / (y1 - y0));
  const fmt = (v: number) => (Math.abs(v) >= 100 ? Math.round(v).toLocaleString() : Number(v.toFixed(2)).toString());
  const held = done.filter(c => c.verdict === 'held').length;
  const up = done[0]!.direction === 'up';
  return (
    <div data-testid="measure-history"><Card className="space-y-2 text-xs">
      <div className="flex items-baseline gap-2">
        <p className="flex-1 text-sm font-medium">Its measure</p>
        <span className="text-muted-foreground">{up ? 'higher' : 'lower'} is better · {held} of {done.length} held</span>
      </div>
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Measure from ${fmt(points[0]!.value)} to ${fmt(points.at(-1)!.value)}`}>
          {ticks.map(v => (
            <g key={v}>
              <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="stroke-border" strokeWidth={1} />
              <text x={L - 5} y={y(v) + 3} textAnchor="end" className="fill-muted-foreground" fontSize={9}>{fmt(v)}</text>
            </g>
          ))}
          <path d={points.map((p, i) => `${i ? 'L' : 'M'}${x(i)},${y(p.value)}`).join(' ')} fill="none" className="stroke-[#257de0] dark:stroke-[#338ced]" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {points.map((p, i) => (
            <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <circle cx={x(i)} cy={y(p.value)} r={12} fill="transparent" />
              <circle
                cx={x(i)}
                cy={y(p.value)}
                r={hover === i ? 5.5 : 4.5}
                strokeWidth={2}
                className={p.verdict === 'held' || p.verdict === 'start' ? 'fill-[#257de0] stroke-card dark:fill-[#338ced]' : 'fill-card stroke-[#257de0] dark:stroke-[#338ced]'}
              />
            </g>
          ))}
          <text x={x(points.length - 1) - 8} y={y(points.at(-1)!.value) - 8} textAnchor="end" className="fill-foreground" fontSize={10} fontWeight={600}>
            {fmt(points.at(-1)!.value)}
          </text>
          <text x={x(0)} y={H - 4} textAnchor="start" className="fill-muted-foreground" fontSize={9}>before</text>
          <text x={x(points.length - 1)} y={H - 4} textAnchor="end" className="fill-muted-foreground" fontSize={9}>now</text>
        </svg>
        {hover !== null && (
          <div
            className="pointer-events-none absolute top-0 z-10 max-w-56 rounded-lg border border-border bg-background px-2 py-1 shadow-md"
            style={{ left: `${(x(hover) / W) * 100}%`, transform: `translateX(${hover === 0 ? '0' : hover === points.length - 1 ? '-100%' : '-50%'})` }}
          >
            <p className="font-medium">{points[hover]!.label}</p>
            <p>Runs {points[hover]!.runs.map(fmt).join(', ')}</p>
            <p className="text-muted-foreground">{points[hover]!.verdict === 'start' ? 'starting point' : points[hover]!.verdict} · {ago(points[hover]!.at)}</p>
          </div>
        )}
      </div>
      <details>
        <summary className="text-muted-foreground">Every change, as a table</summary>
        <table className="mt-1 w-full">
          <tbody>
            {done.map(c => (
              <tr key={c.id} className="border-t border-border align-top">
                <td className="py-1 pr-2">{c.expectation}</td>
                <td className="whitespace-nowrap py-1 pr-2 tabular-nums text-muted-foreground">{c.baseline.map(fmt).join(', ')} → {c.samples.map(fmt).join(', ')}</td>
                <td className="py-1">{c.verdict}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </Card></div>
  );
}

export function BotPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [pane, setPane] = useState<'about' | 'chat'>('about');
  const bots = useApi<BotView[]>('/bots');
  const decisions = useApi<Decision[]>('/decisions');
  const checks = useApi<Check[]>('/checks');
  const sessions = useApi<Session[]>('/sessions');
  const wake = useSend<string>(note => [`/bots/${id}/wake`, 'POST', { note }]);
  const remove = useSend<void>(() => [`/bots/${id}`, 'DELETE']);
  const sayBack = useSend<void>(() => [`/bots/${id}/say-back`, 'POST']);
  const pause = useSend<boolean>(on => [`/bots/${id}/pause`, 'POST', { on }]);
  const bot = bots.data?.find(b => b.id === id);
  if (!bot) return <Empty>{bots.data ? 'No such Bot.' : 'Loading…'}</Empty>;
  const mine = (sessions.data ?? []).filter(s => s.botId === id && s.parentId);
  const measured = (checks.data ?? []).filter(c => c.botId === id);
  return (
    <Page
      bleed
      title={<><Avatar id={bot.id} size={22} /> {bot.name}</>}
      actions={
        <>
          {!!bot.intervalMinutes && (
            <Toggle
              checked={!bot.paused}
              disabled={pause.isPending}
              onChange={on => pause.mutate(!on)}
              title={bot.paused ? `Paused: it wakes only when you ask. On, it wakes ${every(bot.intervalMinutes)}.` : `On: it wakes ${every(bot.intervalMinutes)}. Pause to have it wake only when you ask.`}
            >
              <span className="text-xs text-muted-foreground">{bot.paused ? 'Paused' : 'On schedule'}</span>
            </Toggle>
          )}
          <ShareButton collection="bots" id={bot.id} name={bot.name} />
          <AskFirst size="sm" variant="ghost" ask={`Delete ${bot.name}?`} yes="Delete" onYes={() => remove.mutate(undefined, { onSuccess: () => navigate('/bots') })}>Delete</AskFirst>
          <Button size="sm" disabled={bot.status === 'Working'} onClick={() => wake.mutate('')}>Wake now</Button>
        </>
      }
    >
      <div className="flex h-full min-h-0 flex-col lg:flex-row">
        {/* On a narrow window the two halves take turns instead of squeezing each other. */}
        <div className="flex shrink-0 gap-1 border-b border-border p-2 lg:hidden" role="tablist" aria-label="Bot page">
          {(['about', 'chat'] as const).map(v => (
            <button key={v} role="tab" aria-selected={pane === v} onClick={() => setPane(v)} className={`flex-1 rounded-md px-2 py-1 text-sm ${pane === v ? 'bg-muted font-medium' : 'text-muted-foreground'}`}>
              {v === 'about' ? 'Goal and progress' : 'Conversation'}
            </button>
          ))}
        </div>
        <div className={`min-h-0 min-w-0 flex-1 flex-col lg:order-none lg:flex ${pane === 'chat' ? 'flex' : 'hidden'}`}>
          {bot.leadSessionId ? (
            <>
              <div className="flex min-h-0 flex-1 flex-col">
                <Chat key={bot.leadSessionId} sessionId={bot.leadSessionId} placeholder={`Ask ${bot.name} to build features, fix bugs, or work on your code`} />
              </div>
              <Problem error={wake.error} />
            </>
          ) : (
            <div className="m-auto w-full max-w-xl space-y-4 p-4">
              <div className="flex flex-col items-center gap-2 text-center">
                <Avatar id={bot.id} size={44} />
                <p className="text-lg font-semibold">{bot.name}</p>
                <p className="max-w-md text-sm text-muted-foreground">{bot.goal}</p>
                <p className="text-xs text-muted-foreground">{bot.intervalMinutes && !bot.paused ? `Wakes on its own ${every(bot.intervalMinutes)}` : 'Wakes only when you ask'} · hasn't started yet</p>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                {['What will you look at first?', 'Check the measure and tell me where it stands'].map(q => (
                  <button key={q} type="button" disabled={wake.isPending} onClick={() => wake.mutate(q)} className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">{q}</button>
                ))}
              </div>
              <Composer placeholder={`Tell ${bot.name} something, or just wake it`} busy={wake.isPending} error={wake.error} onSend={(text, _m, done) => wake.mutate(text, { onSuccess: done })} />
            </div>
          )}
        </div>
        <aside className={`min-h-0 flex-1 overflow-auto p-3 pb-16 lg:block lg:w-96 lg:flex-none lg:border-l lg:border-border ${pane === 'about' ? 'block' : 'hidden'}`}>
          <Sections
            page="bot"
            className="space-y-3"
            sections={[
              { id: 'needs-you', label: 'What needs you', node: <DecisionStack decisions={(decisions.data ?? []).filter(d => d.botId === id)} /> },
              {
                id: 'goal',
                label: 'Goal',
                node: (
                  <Card className="space-y-3 text-sm">
                    <dl className="space-y-2.5">
                      <div><dt className="text-xs text-muted-foreground">Goal</dt><dd>{bot.goal}</dd></div>
                      <div><dt className="text-xs text-muted-foreground">How you know</dt><dd>{bot.measure || 'Not said yet'}</dd></div>
                      {bot.process && <div><dt className="text-xs text-muted-foreground">How you do it{bot.processMode === 'exact' ? ' (followed exactly)' : ''}</dt><dd className="whitespace-pre-line">{bot.process}</dd></div>}
                      <div><dt className="text-xs text-muted-foreground">Asks first</dt><dd>{bot.askFirst || 'Nothing listed'}</dd></div>
                      {bot.never && <div><dt className="text-xs text-muted-foreground">Never</dt><dd>{bot.never}</dd></div>}
                    </dl>
                    <div className="-mx-2 flex flex-wrap gap-1 border-t border-border pt-2">
                      <Button size="sm" variant="ghost" render={<Link to={`/bots/${bot.id}/edit`} />}>Change the brief</Button>
                      <Button size="sm" variant="ghost" disabled={bot.status === 'Working' || sayBack.isPending} onClick={() => sayBack.mutate(undefined)}>
                        Hear its job back
                      </Button>
                      <Problem error={sayBack.error} />
                    </div>
                  </Card>
                ),
              },
              { id: 'pages', label: 'Its pages', node: <PagesCard bot={bot} /> },
              ...(bot.intervalMinutes ? [{ id: 'trust', label: 'Trust', node: <TrustCard bot={bot} /> }] : []),
              ...(measured.some(c => c.samples.length && c.baseline.length) ? [{ id: 'measure', label: 'Its measure', node: <MeasureHistory checks={measured} /> }] : []),
              ...(mine.length
                ? [
                    {
                      id: 'sessions',
                      later: true,
                      label: 'Its sessions',
                      node: (
                        <Card className="space-y-1">
                          <p className="text-sm font-medium">Its sessions</p>
                          {mine.map(s => (
                            <Link key={s.id} to={`/sessions/${s.id}`} className="block truncate text-sm hover:underline">
                              {s.title} <span className="text-xs text-muted-foreground">· {s.activity || s.status}</span>
                            </Link>
                          ))}
                        </Card>
                      ),
                    },
                  ]
                : []),
              ...(measured.some(c => !c.samples.length)
                ? [
                    {
                      id: 'waiting',
                      label: 'Waiting to be measured',
                      node: (
                        <Card className="space-y-1 text-xs">
                          <p className="text-sm font-medium">Waiting to be measured</p>
                          {measured.filter(c => !c.samples.length).map(c => (
                            <p key={c.id}>
                              {c.expectation} <span className="text-muted-foreground">· from {c.baseline.join(', ')} · {ago(c.createdAt)}</span>
                            </p>
                          ))}
                        </Card>
                      ),
                    },
                  ]
                : []),
              ...(bot.memory.length
                ? [
                    {
                      id: 'memory',
                      later: true,
                      label: 'Memory',
                      node: (
                        <details className="text-xs">
                          <summary className="cursor-pointer">Memory ({bot.memory.length})</summary>
                          <ul className="mt-1 list-disc pl-4">{bot.memory.map((m, i) => <li key={i}>{m}</li>)}</ul>
                        </details>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        </aside>
      </div>
    </Page>
  );
}
