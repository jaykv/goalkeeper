/**
 * A weekly checkup of each Bot, with no model: it looks at what the Bot did and what you did with
 * it, and only speaks up when something is worth changing. Nothing changes until you choose.
 *  - Wasted wakes: most recent scheduled runs found nothing to do, so it offers a slower schedule.
 *  - Repeated corrections: you keep turning its changes down or writing your own answers, so its
 *    brief is probably missing something; it offers to have it say its job back.
 */
import type { Bot, Decision } from '@goalkeeper/sdk';
import { every } from '@goalkeeper/sdk';
import type { Inbox } from '../needs-you/api.ts';
import type { Store } from '../store/api.ts';
import type { Bots } from './api.ts';

export const WEEK = 7 * 86_400_000;
export const SLOW_DOWN = 'Slow it down';
export const HEAR_IT_BACK = 'Hear its job back';
export const LEAVE_IT = 'Leave it as it is';

/** Slower, on the same steps the New Bot form offers. */
export const slower = (minutes: number) => [60, 240, 1440, 10_080].find(m => m > minutes) ?? minutes;

interface Checked {
  id: string;
  at: number;
  /** The open question this checkup asked, and what it would do. */
  asked?: { decisionId: string; kind: 'slow' | 'brief'; to?: number };
}

export function createCheckup({ store, inbox, bots }: { store: Store; inbox: Inbox; bots: Bots }) {
  const checked = store.collection<Checked>('bot-checkups');

  /** What the last week says about one Bot, or nothing worth saying. */
  function look(bot: Bot, now: number): { kind: 'slow' | 'brief'; title: string; detail: string; to?: number; evidence: Decision['evidence'] } | undefined {
    const recent = inbox.list().filter(d => d.botId === bot.id && now - d.createdAt < WEEK);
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
        checked.put({ id: bot.id, at: now });
        continue;
      }
      const decision = inbox.add({
        kind: 'choose',
        title: found.title,
        detail: found.detail,
        botId: bot.id,
        evidence: [{ label: 'Weekly checkup', value: 'nothing changes until you choose' }, ...found.evidence],
        options:
          found.kind === 'slow'
            ? [{ id: SLOW_DOWN, label: SLOW_DOWN, recommended: true }, { id: LEAVE_IT, label: LEAVE_IT }]
            : [{ id: HEAR_IT_BACK, label: HEAR_IT_BACK, recommended: true }, { id: LEAVE_IT, label: LEAVE_IT }],
      });
      checked.put({ id: bot.id, at: now, asked: { decisionId: decision.id, kind: found.kind, to: found.to } });
      raised.push(decision);
    }
    return raised;
  }

  /** Does what you chose on a checkup's question. */
  function resolved(decision: Decision) {
    const mine = decision.botId ? checked.get(decision.botId) : undefined;
    if (!mine?.asked || mine.asked.decisionId !== decision.id) return;
    checked.put({ id: mine.id, at: mine.at });
    const bot = bots.list().find(b => b.id === mine.id);
    if (!bot) return;
    if (decision.resolution === SLOW_DOWN && mine.asked.to) {
      const { status: _s, needsYou: _n, record: _r, ...plain } = bot as Bot & { status?: string; needsYou?: number; record?: unknown };
      bots.update(bot.id, { ...plain, intervalMinutes: mine.asked.to });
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
