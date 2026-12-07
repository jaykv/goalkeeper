/**
 * A weekly checkup of each Bot, with no model: it looks at what the Bot did and what you did with
 * it, and only speaks up when something is worth changing. Nothing changes until you choose.
 *  - Wasted wakes: most recent scheduled runs found nothing to do, so it offers a slower schedule.
 *  - Repeated corrections: you keep turning its changes down or writing your own answers, or your
 *    messages to it read like friction ("wrong", "i said", the same ask twice), so its brief is
 *    probably missing something; it offers to have it say its job back.
 *  - Stuck: its schedule has stopped because too much waits on you; it offers to clear old reports.
 *  - Two Bots on one job: it says so, and leaves deleting one to you.
 */
import type { Bot, Decision } from '@goalkeeper/sdk';
import { every } from '@goalkeeper/sdk';
import type { Inbox } from '../needs-you/api.ts';
import type { Sessions } from '../sessions/api.ts';
import type { Store } from '../store/api.ts';
import type { Bots } from './api.ts';

export const WEEK = 7 * 86_400_000;
export const SLOW_DOWN = 'Slow it down';
export const HEAR_IT_BACK = 'Hear its job back';
export const LEAVE_IT = 'Leave it as it is';
export const CLEAR_REPORTS = 'Mark its old reports read';

/** Words a person uses when a Bot got it wrong. */
const FRICTION = /\b(stop|wrong|i said|i told you|undo|not what i|that's not|thats not|again|no,)\b/i;

/** Words that carry meaning, for telling whether two goals are the same job. */
const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);
export function sameJob(a: string, b: string): boolean {
  const x = words(a), y = words(b);
  if (!x.size || !y.size) return false;
  const shared = [...x].filter(w => y.has(w)).length;
  return shared / new Set([...x, ...y]).size >= 0.6;
}

/** Slower, on the same steps the New Bot form offers. */
export const slower = (minutes: number) => [60, 240, 1440, 10_080].find(m => m > minutes) ?? minutes;

type Kind = 'slow' | 'brief' | 'stuck' | 'duplicate';

interface Checked {
  id: string;
  at: number;
  /** The open question this checkup asked, and what it would do. */
  asked?: { decisionId: string; kind: Kind; to?: number; twin?: string };
  /** A twin you have already been told about, so it is not raised every week. */
  twinNoted?: string;
}

export function createCheckup({ store, inbox, bots, sessions }: { store: Store; inbox: Inbox; bots: Bots; sessions: Sessions }) {
  const checked = store.collection<Checked>('bot-checkups');

  /** What the last week says about one Bot, or nothing worth saying. */
  function look(bot: Bot, now: number): { kind: Kind; title: string; detail: string; to?: number; twin?: string; evidence: Decision['evidence'] } | undefined {
    const recent = inbox.list().filter(d => d.botId === bot.id && now - d.createdAt < WEEK);
    // What you wrote to it this week, in its own conversations.
    const said = sessions
      .list()
      .filter(s => s.botId === bot.id && (s.mode === 'lead' || s.mode === 'restate'))
      .flatMap(s => sessions.events(s.id))
      .filter((e): e is Extract<typeof e, { type: 'user' }> => e.type === 'user' && !!e.person && now - e.at < WEEK)
      .map(e => e.text.trim());
    const counted = new Map<string, number>();
    for (const t of said) counted.set(t.toLowerCase(), (counted.get(t.toLowerCase()) ?? 0) + 1);
    const friction = said.filter(t => FRICTION.test(t) || (counted.get(t.toLowerCase()) ?? 0) > 1);
    if (friction.length >= 2) {
      return {
        kind: 'brief',
        title: `${bot.name} keeps needing correcting`,
        detail: `This week ${friction.length} of your messages to it were corrections or the same ask again. Have it say its job back with what you told it, and correct it there, so the rule is written down.`,
        evidence: [...new Set(friction)].slice(0, 3).map(t => ({ label: 'You said', value: t.length > 140 ? `${t.slice(0, 140)}…` : t })),
      };
    }
    const reports = recent.filter(d => d.kind === 'read' && d.title === `${bot.name} report`);
    const idle = reports.filter(d => !d.evidence.some(e => e.label === 'Started'));
    const changes = recent.filter(d => d.kind === 'approve' && d.status === 'resolved');
    const turnedDown = changes.filter(d => d.resolution !== 'approve');
    // Answers you wrote yourself, rather than one it offered: it is asking the wrong questions.
    const ownAnswers = recent.filter(d => d.kind === 'choose' && d.status === 'resolved' && d.resolution !== 'dismiss' && !d.options?.some(o => o.id === d.resolution));
    if (turnedDown.length >= 2 && turnedDown.length * 2 >= changes.length) {
      return {
        kind: 'brief',
        title: `${bot.name} keeps missing what you want`,
        detail: `This week you turned down ${turnedDown.length} of its ${changes.length} changes. Its brief is probably missing a rule you follow without noticing. Have it say its job back, and correct it there, or change the brief yourself.`,
        evidence: turnedDown.slice(0, 3).map(d => ({ label: 'Turned down', value: d.title.replace(/^Review: /, '') })),
      };
    }
    if (ownAnswers.length >= 2) {
      return {
        kind: 'brief',
        title: `${bot.name}'s questions keep missing`,
        detail: `This week you wrote your own answer ${ownAnswers.length} times instead of picking one it offered. Have it say its job back with what you told it, and correct it there.`,
        evidence: ownAnswers.slice(0, 3).map(d => ({ label: 'You answered', value: d.resolution! })),
      };
    }
    const waitingOn = inbox.list().filter(d => d.botId === bot.id && d.status === 'open');
    if (bot.intervalMinutes && waitingOn.length >= 5 && now - (bot.lastWakeAt ?? bot.createdAt) > Math.max(86_400_000, bot.intervalMinutes * 180_000)) {
      const reads = waitingOn.filter(d => d.kind === 'read').length;
      return {
        kind: 'stuck',
        title: `${bot.name} has stopped waking`,
        detail: `It waits on ${waitingOn.length} things from you, so its schedule is paused${bot.lastWakeAt ? `; it last woke ${Math.round((now - bot.lastWakeAt) / 86_400_000)} days ago` : ''}. ${reads ? `Marking its ${reads} old reports read lets it carry on; its questions and changes stay for you.` : 'Answer its questions or changes in Needs you to let it carry on.'}`,
        evidence: [{ label: 'Waiting on you', value: String(waitingOn.length) }],
      };
    }
    const noted = checked.get(bot.id)?.twinNoted;
    const twin = bots.list().find(b => b.id !== bot.id && b.id !== noted && b.createdAt < bot.createdAt && b.repoId === bot.repoId && sameJob(b.goal, bot.goal));
    if (twin) {
      return {
        kind: 'duplicate',
        twin: twin.id,
        title: `${twin.name} and ${bot.name} own the same job`,
        detail: `Both work from the same repository toward nearly the same goal, so they may repeat each other's work. Consider deleting one, or giving each a narrower goal and anti-jobs.`,
        evidence: [
          { label: twin.name, value: twin.goal },
          { label: bot.name, value: bot.goal },
        ],
      };
    }
    const to = slower(bot.intervalMinutes);
    if (bot.intervalMinutes && reports.length >= 4 && idle.length * 4 >= reports.length * 3 && to > bot.intervalMinutes) {
      return {
        kind: 'slow',
        to,
        title: `Slow ${bot.name} to ${every(to)}?`,
        detail: `${idle.length} of its ${reports.length} runs this week found nothing worth doing. Each run still costs a session. It can wake ${every(to)} instead; you can always wake it by hand.`,
        evidence: [
          { label: 'Now', value: `wakes ${every(bot.intervalMinutes)}` },
          { label: 'Idle runs', value: `${idle.length} of ${reports.length}` },
        ],
      };
    }
  }

  /** Checks each Bot not checked for a week. Quiet unless it has something to propose. */
  function run(now = Date.now(), force = false): Decision[] {
    const raised: Decision[] = [];
    for (const bot of bots.list()) {
      const last = checked.get(bot.id);
      if (last?.asked && inbox.list().find(d => d.id === last.asked!.decisionId)?.status === 'open') continue;
      if (!force && last && now - last.at < WEEK) continue;
      // A Bot younger than a week has not shown a pattern yet.
      if (!force && now - bot.createdAt < WEEK) continue;
      const found = look(bot, now);
      if (!found) {
        checked.put({ ...checked.get(bot.id), id: bot.id, at: now, asked: undefined });
        continue;
      }
      const decision = inbox.add({
        kind: 'choose',
        title: found.title,
        detail: found.detail,
        botId: bot.id,
        evidence: [{ label: 'Weekly checkup', value: 'nothing changes until you choose' }, ...found.evidence],
        options: [
          {
            id: found.kind === 'slow' ? SLOW_DOWN : found.kind === 'stuck' ? CLEAR_REPORTS : found.kind === 'duplicate' ? LEAVE_IT : HEAR_IT_BACK,
            label: found.kind === 'slow' ? SLOW_DOWN : found.kind === 'stuck' ? CLEAR_REPORTS : found.kind === 'duplicate' ? 'Noted, I will look' : HEAR_IT_BACK,
            recommended: true,
          },
          ...(found.kind === 'duplicate' ? [] : [{ id: LEAVE_IT, label: LEAVE_IT }]),
        ],
      });
      checked.put({ ...checked.get(bot.id), id: bot.id, at: now, asked: { decisionId: decision.id, kind: found.kind, to: found.to, twin: found.twin } });
      raised.push(decision);
    }
    return raised;
  }

  /** Does what you chose on a checkup's question. */
  function resolved(decision: Decision) {
    const mine = decision.botId ? checked.get(decision.botId) : undefined;
    if (!mine?.asked || mine.asked.decisionId !== decision.id) return;
    checked.put({ id: mine.id, at: mine.at, twinNoted: mine.asked.twin ?? mine.twinNoted });
    const bot = bots.list().find(b => b.id === mine.id);
    if (!bot) return;
    if (decision.resolution === SLOW_DOWN && mine.asked.to) {
      const { status: _s, needsYou: _n, record: _r, ...plain } = bot as Bot & { status?: string; needsYou?: number; record?: unknown };
      bots.update(bot.id, { ...plain, intervalMinutes: mine.asked.to });
    }
    if (decision.resolution === CLEAR_REPORTS) {
      for (const d of inbox.list().filter(d => d.botId === bot.id && d.status === 'open' && d.kind === 'read')) void inbox.resolve(d.id, 'ack').catch(() => {});
    }
    if (decision.resolution === HEAR_IT_BACK) {
      try {
        bots.sayBack(bot.id);
      } catch (error) {
        console.error(`Could not have ${bot.name} say its job back:`, error);
      }
    }
  }

  return { run, resolved };
}
