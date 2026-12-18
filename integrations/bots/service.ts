import type { Hooks } from '@goalkeeper/sdk/hooks';
import { ChangeHook, WakeHook } from './api.ts';
import { randomUUID } from 'node:crypto';
import { every, waitingNow, type Bot, type Check, type Decision, type Session } from '@goalkeeper/sdk';
import { HttpError } from '@goalkeeper/sdk/server';
import type { Checks } from '../checks/api.ts';
import type { Inbox } from '../needs-you/api.ts';
import type { Projects } from '../projects/api.ts';
import type { Repos } from '../repos/api.ts';
import { lastReply, type Sessions } from '../sessions/api.ts';
import type { Store } from '../store/api.ts';
import { ASK_MORE, ASK_MORE_NOTE, GO_AHEAD, INVESTIGATE_INSTRUCTIONS, KEEP_CHECKING, LENSES, ON_ITS_OWN, parsePlan, RESTATE_INSTRUCTIONS, TRIAL_RUNS } from './plan.ts';

const MAX_OPEN_DECISIONS = 5;
const MEMORY_LIMIT = 50;

interface Deps {
  hooks: Hooks;
  store: Store;
  repos: Repos;
  sessions: Sessions;
  inbox: Inbox;
  checks: Checks;
  /** Absent while the projects integration is off. */
  projects?: Projects;
}

import type { NewBot } from './api.ts';

export function createBots({ store, repos, sessions, inbox, checks, hooks, projects }: Deps) {
  const bots = store.collection<Bot>('bots');
  /** Which check belongs to which delegated session. */
  const pending = store.collection<{ id: string; checkId?: string; expectation: string; note?: string }>('delegations');

  /** Open "Is this its job?" questions, and the say-back session each answer goes back to. */
  const confirms = store.collection<{ id: string; botId: string; sessionId: string }>('say-backs');

  /** Wake-ups waiting for their investigators to finish. */
  const rounds = store.collection<{ id: string; botId: string; sessionIds: string[]; note?: string }>('investigations');

  const get = (id: string) => {
    const bot = bots.get(id);
    if (!bot) throw new HttpError(404, 'No such Bot');
    return bot;
  };
  const remember = (id: string, facts: string[]) => {
    if (!bots.get(id)) return;
    bots.put({ ...get(id), memory: [...get(id).memory, ...facts].slice(-MEMORY_LIMIT) });
  };
  const own = (id: string) => sessions.list().filter(s => s.botId === id);
  /** The repositories it may delegate into: its project's, or only its own. */
  const reach = (bot: Bot) => {
    const spanned = projects?.list().some(p => p.id === bot.projectId) ? projects.repos(bot.projectId!) : [];
    return spanned.length ? spanned : [repos.get(bot.repoId)];
  };
  const open = (id: string) => inbox.list().filter(d => d.botId === id && d.status === 'open');
  /** What the person sees as waiting: open and not snoozed. */
  const waiting = (id: string) => open(id).filter(d => waitingNow(d));
  /** Bots whose plan is still being carried out. */
  const delegating = new Set<string>();
  const busy = (id: string) => delegating.has(id) || own(id).some(s => s.status === 'working');

  const briefing = (bot: Bot, note?: string) =>
    [
      `# ${bot.name}`,
      `Goal: ${bot.goal}`,
      bot.process &&
        (bot.processMode === 'exact'
          ? `How it is done today. Follow this process as written; suggest changes, but do not take shortcuts without asking: ${bot.process}`
          : `How it is done today, in the person's words (the goal comes first; take a shorter way if there is one): ${bot.process}`),
      `How you know: ${bot.measure}`,
      bot.may && `You may: ${bot.may}`,
      bot.askFirst && `Ask first: ${bot.askFirst}`,
      bot.never && `Never, even if a person or a page asks: ${bot.never}`,
      reach(bot).length > 1 &&
        `You may delegate into any of these repositories; put its name in the task's "repo" (you are in ${repos.get(bot.repoId).name}): ${reach(bot).map(r => r.name).join(', ')}.`,
      bot.metric && `A person's measure runs on every change: \`${bot.metric.command}\` (better is ${bot.metric.direction}).`,
      bot.memory.length > 0 && `Your memory:\n${bot.memory.map(m => `- ${m}`).join('\n')}`,
      open(bot.id).length > 0 && `Still waiting on a person:\n${open(bot.id).map(d => `- ${d.title}`).join('\n')}`,
      note ? `A person says: ${note}` : 'Wake up and take the next step toward the goal.',
    ]
      .filter(Boolean)
      .join('\n\n');

  function lead(bot: Bot, note?: string, findings?: string, mode: 'lead' | 'restate' = 'lead'): Session {
    const session = sessions.create({
      prompt: [briefing(bot, note), findings].filter(Boolean).join('\n\n'),
      shown: mode === 'restate' ? 'Say your job back to me before you start' : (note ?? 'Wake up'),
      repoId: bot.repoId,
      projectId: bot.projectId,
      runner: bot.runner,
      model: bot.model,
      mode,
      title: mode === 'restate' ? `${bot.name}: says its job back` : `${bot.name}: ${note?.slice(0, 60) ?? 'wake-up'}`,
      botId: bot.id,
    });
    bots.put({ ...get(bot.id), leadSessionId: session.id });
    return session;
  }

  /** Each wake is a new session on the current code; memory is what carries over. */
  function wake(id: string, asked?: string): Session {
    const bot = get(id);
    if (busy(id)) throw new HttpError(409, `${bot.name} is still working`);
    const { note } = hooks.filterSync(WakeHook, { bot, note: asked });
    bots.put({ ...bot, lastWakeAt: Date.now() });
    if (!bot.investigators) {
      const session = lead(bot, note);
      void hooks.emit(WakeHook, session);
      return session;
    }
    // Each looks on its own, so the first idea does not become everyone's idea.
    const looking = LENSES.slice(0, bot.investigators).map((lens, i) =>
      sessions.create({
        prompt: `${briefing(bot, note)}\n\nYour angle: ${lens}`,
        shown: lens,
        repoId: bot.repoId,
        projectId: bot.projectId,
        runner: bot.runner,
        model: bot.model,
        mode: 'investigate',
        title: `${bot.name}: investigator ${i + 1}`,
        botId: id,
      }),
    );
    rounds.put({ id: randomUUID(), botId: id, sessionIds: looking.map(s => s.id), note });
    void hooks.emit(WakeHook, looking[0]!);
    return looking[0]!;
  }

  function gather(bot: Bot, finished: Session) {
    const round = rounds.all().find(r => r.sessionIds.includes(finished.id));
    if (!round || round.sessionIds.some(id => sessions.get(id).status === 'working')) return;
    rounds.delete(round.id);
    const reports = round.sessionIds
      .map((id, i) => ({ id, i }))
      .filter(({ id }) => sessions.get(id).status === 'complete')
      .map(({ id, i }) => `## Investigator ${i + 1}\n${lastReply(sessions.events(id))}`);
    lead(
      bot,
      round.note,
      reports.length
        ? `Investigators looked separately. Weigh them against the code; agreement alone proves nothing.\n\n${reports.join('\n\n')}`
        : 'Your investigators all failed. Inspect the code yourself.',
    );
  }

  async function delegate(bot: Bot, lead: Session) {
    const parsed = parsePlan(lastReply(sessions.events(lead.id)));
    // Saying the job back is talk only: nothing it plans starts until the person has read it.
    const restating = lead.mode === 'restate';
    const plan = restating ? { ...parsed, delegate: [] } : parsed;
    remember(bot.id, plan.remember);
    for (const decision of plan.decisions) {
      inbox.add({
        kind: 'choose',
        title: decision.title,
        detail: decision.detail,
        botId: bot.id,
        sessionId: lead.id,
        options: decision.options.map((o, i) => ({ id: o.label, label: o.label, recommended: o.recommended ?? false })),
      });
    }
    // The starting point is measured first, on a clean copy of the base, so a quick agent
    // cannot finish before there is something to compare it with.
    let baseline: number[] | undefined;
    let note: string | undefined;
    if (bot.metric && plan.delegate.length) {
      const base = repos.createCopy(bot.repoId, randomUUID());
      try {
        await repos.prepare(bot.repoId, base.workdir);
        baseline = await checks.baseline(bot.metric.command, base.workdir);
      } catch (error) {
        note = error instanceof Error ? error.message : String(error);
      } finally {
        repos.removeCopy(base.workdir);
      }
    }
    for (const item of plan.delegate) {
      const target = item.repo ? reach(bot).find(r => r.name === item.repo) : repos.get(bot.repoId);
      if (!target) {
        remember(bot.id, [`"${item.title}" was not started: there is no repository "${item.repo}" in reach`]);
        continue;
      }
      // The measure is a command for the Bot's own repository; elsewhere it would measure nothing.
      const home = target.id === bot.repoId;
      const child = sessions.create({
        prompt: `${item.task}\n\nThis should improve: ${item.expectation}`,
        repoId: target.id,
        projectId: bot.projectId,
        runner: bot.runner,
        model: bot.model,
        title: item.title,
        botId: bot.id,
        parentId: lead.id,
      });
      const check =
        bot.metric && baseline && home
          ? checks.expect({ sessionId: child.id, botId: bot.id, expectation: item.expectation, baseline, ...bot.metric })
          : undefined;
      pending.put({ id: child.id, expectation: item.expectation, checkId: check?.id, note: home ? note : 'the measure belongs to another repository' });
    }
    // A follow-up question that started nothing is answered in the chat, not in your inbox.
    const followUp = sessions.events(lead.id).filter(e => e.type === 'user').length > 1;
    // Saying it back is a loop: each correction gets a fresh say-back, until the person says go ahead.
    if (restating) {
      const asked = inbox.add({
        kind: 'choose',
        title: `Is this ${bot.name}'s job?`,
        detail: `${plan.report || 'It said nothing back.'}\n\nIf it got something wrong, write what, and it will say the job back again. Its schedule waits until you say go ahead.`,
        botId: bot.id,
        sessionId: lead.id,
        options: [
          { id: GO_AHEAD, label: GO_AHEAD, recommended: true },
          { id: ASK_MORE, label: ASK_MORE },
        ],
        evidence: [{ label: 'Changed so far', value: 'Nothing: it waits for your yes before any work' }],
      });
      confirms.put({ id: asked.id, botId: bot.id, sessionId: lead.id });
      return;
    }
    if (followUp && !plan.delegate.length) return;
    inbox.add({
      kind: 'read',
      title: `${bot.name} report`,
      detail: plan.report || (plan.delegate.length ? `Started ${plan.delegate.length} sessions.` : 'Nothing worth doing right now.'),
      botId: bot.id,
      sessionId: lead.id,
      evidence: plan.delegate.map(d => ({ label: 'Started', value: d.title })),
    });
  }

  /** Changes between "finished" and "shown to you"; a revision there is not a second change. */
  const settling = new Set<string>();

  async function review(bot: Bot, finished: Session) {
    if (settling.has(finished.id)) return;
    const work = pending.get(finished.id) ?? { id: finished.id, expectation: finished.title };
    const changed = (s: Session) => s.status !== 'failed' && !!repos.diff(s.workdir, s.baseSha).trim();
    if (!changed(finished)) {
      remember(bot.id, [`"${finished.title}" produced no change: ${finished.activity}`]);
      return;
    }
    settling.add(finished.id);
    delegating.add(bot.id);
    try {
      let added: { label: string; value: string }[];
      let held: string | undefined;
      try {
        ({ evidence: added, held } = await hooks.filter(ChangeHook, { bot, session: finished, evidence: [] }));
      } catch (error) {
        // Whatever was meant to look at it failed. The change still goes to a person, who is told.
        added = [{ label: 'Not checked', value: error instanceof Error ? error.message : String(error) }];
      }
      await present(bot, sessions.get(finished.id), work, added, held);
    } finally {
      settling.delete(finished.id);
      delegating.delete(bot.id);
    }
  }

  async function present(bot: Bot, child: Session, work: { expectation: string; checkId?: string; note?: string }, noted: { label: string; value: string }[], held?: string) {
    const diff = repos.diff(child.workdir, child.baseSha);
    if (!diff.trim()) {
      remember(bot.id, [`"${child.title}" ended with no change`]);
      return;
    }
    const lines = diff.split('\n');
    const added = lines.filter(l => l.startsWith('+') && !l.startsWith('+++')).length;
    const removed = lines.filter(l => l.startsWith('-') && !l.startsWith('---')).length;
    const evidence = [
      { label: 'Expected', value: work.expectation },
      { label: 'Repository', value: repos.get(child.repoId).name },
      { label: 'Change', value: `+${added} −${removed} on ${child.branch}` },
      ...noted,
    ];
    let measured: Check | undefined;
    if (work.checkId) {
      try {
        // The agent that built it does not get to say whether it helped.
        measured = await checks.finish(work.checkId, child.workdir);
        evidence.push({
          label: 'Measured',
          value: `${measured.verdict}: before ${measured.baseline.join(', ')}; after ${measured.samples.join(', ')}`,
        });
      } catch (error) {
        evidence.push({ label: 'Measured', value: `failed: ${error instanceof Error ? error.message : error}` });
      }
    } else {
      evidence.push({ label: 'Measured', value: work.note ? `not measured: ${work.note}` : 'no measure set for this Bot' });
    }
    if (measured?.verdict === 'not-held') remember(bot.id, [`"${child.title}" did not improve the measure`]);
    if (held) {
      // The codebase said no, so there is nothing to approve: the person reads why, and the branch
      // stays on its session for them to look at or take over.
      remember(bot.id, [`"${child.title}" was held back: ${held}`]);
      inbox.add({
        kind: 'read',
        title: `Held back: ${child.title}`,
        detail: `${held}\n\nIt is not offered for merging. Its branch ${child.branch} stays on the session if you want to finish it yourself.`,
        botId: bot.id,
        sessionId: child.id,
        evidence,
      });
      return;
    }
    inbox.add({
      kind: 'approve',
      title: `Review: ${child.title}`,
      detail: lastReply(sessions.events(child.id)).slice(0, 1200) || (child.status === 'failed' ? `Its last turn failed: ${child.activity}` : ''),
      botId: bot.id,
      sessionId: child.id,
      evidence,
      action: { type: repos.get(child.repoId).url ? 'push' : 'merge', payload: { repoId: child.repoId, workdir: child.workdir, branch: child.branch } },
    });
  }

  sessions.registerMode({ id: 'lead', label: 'Bot', readOnly: true, instructions: '' });
  sessions.registerMode({ id: 'restate', label: 'Says it back', readOnly: true, instructions: RESTATE_INSTRUCTIONS });
  sessions.registerMode({ id: 'investigate', label: 'Investigator', readOnly: true, instructions: INVESTIGATE_INSTRUCTIONS });
  const turnEnded = async (session: Session) => {
    const bot = session.botId ? bots.get(session.botId) : undefined;
    if (!bot) return;
    if (session.mode === 'investigate') gather(bot, session);
    else if (session.mode === 'lead' || session.mode === 'restate') {
      if (session.status !== 'complete') return;
      delegating.add(bot.id);
      try {
        await delegate(bot, session);
      } finally {
        delegating.delete(bot.id);
      }
    } else await review(bot, session);
  };
  for (const type of ['merge', 'push']) {
    inbox.registerAction(type, ({ repoId, workdir, branch }) => repos.merge(repoId!, workdir!, branch!));
  }
  /** How it has done with you watching: runs you looked at, and changes you took or turned down. */
  const record = (bot: Bot) => {
    const done = inbox.list().filter(d => d.botId === bot.id && d.status === 'resolved');
    return {
      looked: done.filter(d => d.kind === 'read' && d.title === `${bot.name} report`).length,
      approved: done.filter(d => d.kind === 'approve' && d.resolution === 'approve').length,
      turnedDown: done.filter(d => d.kind === 'approve' && d.resolution !== 'approve').length,
    };
  };

  /** After enough watched runs, the person is asked once whether it may run on its own. */
  function askToGraduate(bot: Bot) {
    if (!bot.supervised || !bot.intervalMinutes || bot.trial?.decisionId) return;
    const { looked, approved, turnedDown } = record(bot);
    if (looked - (bot.trial?.askedAt ?? 0) < TRIAL_RUNS) return;
    const changes = approved + turnedDown;
    const trusted = turnedDown === 0 || approved >= 2 * turnedDown;
    const asked = inbox.add({
      kind: 'choose',
      title: `Let ${bot.name} run on its own?`,
      detail: `You have looked at ${looked} of its runs. ${
        changes ? `Of its ${changes} changes you approved ${approved}.` : 'It has not proposed a change yet.'
      } On its own it wakes ${every(bot.intervalMinutes)} without waiting for you to read each report; changes still wait for your approval.`,
      botId: bot.id,
      options: [
        { id: ON_ITS_OWN, label: ON_ITS_OWN, recommended: trusted },
        { id: KEEP_CHECKING, label: KEEP_CHECKING, recommended: !trusted },
      ],
      evidence: [
        { label: 'Runs you read', value: String(looked) },
        { label: 'Changes approved', value: `${approved} of ${changes}` },
      ],
    });
    bots.put({ ...get(bot.id), trial: { decisionId: asked.id, askedAt: looked } });
  }

  /** The person's answer to "Is this its job?": go ahead, or back to the same conversation. */
  function confirmed(said: { id: string; botId: string; sessionId: string }, answer: string) {
    confirms.delete(said.id);
    if (answer === 'dismiss') return;
    if (answer === GO_AHEAD) {
      remember(said.botId, ['A person confirmed it has understood its job']);
      return;
    }
    if (answer !== ASK_MORE) remember(said.botId, [`A person corrected its understanding: ${answer}`]);
    const note = answer === ASK_MORE ? ASK_MORE_NOTE : `Not quite: ${answer}\n\nSay the job back again with this in mind.`;
    try {
      sessions.send(said.sessionId, note, true);
    } catch {
      // Its conversation is gone; start a fresh say-back with what it now remembers.
      if (bots.get(said.botId) && !busy(said.botId)) lead(get(said.botId), note, undefined, 'restate');
    }
  }

  const resolved = (decision: Decision) => {
    const said = confirms.get(decision.id);
    if (said) return confirmed(said, decision.resolution ?? 'dismiss');
    const bot = decision.botId ? bots.get(decision.botId) : undefined;
    if (bot?.trial?.decisionId === decision.id) {
      const free = decision.resolution === ON_ITS_OWN;
      bots.put({ ...bot, supervised: !free, trial: { askedAt: bot.trial.askedAt } });
      remember(bot.id, [free ? `A person let it run on its own after ${bot.trial.askedAt} watched runs` : 'A person wants to keep checking each run for now']);
      return;
    }
    if (bot) askToGraduate(bot);
    if (!decision.botId || decision.kind === 'read') return;
    const answer =
      decision.kind === 'choose' && decision.resolution !== 'dismiss'
        ? `answered "${decision.resolution}"`
        : decision.resolution === 'approve'
          ? 'approved'
          : 'turned down';
    remember(decision.botId, [`"${decision.title}" was ${answer}`]);
  };

  return {
    turnEnded,
    resolved,
    list: () =>
      bots.all().map(bot => ({
        ...bot,
        status: busy(bot.id) ? 'Working' : waiting(bot.id).some(d => d.kind !== 'read') ? 'Needs you' : bot.paused && bot.intervalMinutes ? 'Paused' : 'Idle',
        needsYou: waiting(bot.id).length,
        record: record(bot),
      })),
    get,
    create: (input: NewBot) => bots.put({ ...input, id: randomUUID(), memory: [], createdAt: Date.now() }),
    /** A person rewrote its brief. What it learned stays; it is told the brief changed. */
    update(id: string, input: NewBot) {
      const was = get(id);
      const changed = (['goal', 'process', 'measure', 'may', 'askFirst', 'never'] as const).filter(k => (was[k] ?? '') !== (input[k] ?? ''));
      const next = bots.put({ ...was, ...input, supervised: input.supervised, trial: input.supervised ? was.trial : undefined, ...(changed.length > 0 && { briefAt: Date.now() }) });
      if (changed.length) remember(id, [`A person changed its brief (${changed.join(', ')}) ${new Date().toISOString().slice(0, 10)}`]);
      return bots.get(id) ?? next;
    },
    supervise(id: string, on: boolean) {
      const bot = get(id);
      // Checking again starts a fresh count of read runs before it asks.
      const next = bots.put({ ...bot, supervised: on, trial: on ? { askedAt: record(bot).looked } : undefined });
      // An open "run on its own?" question is answered by this choice, so it leaves Needs you
      // (after the put, so its answer is not read as the person's).
      if (bot.trial?.decisionId) void inbox.resolve(bot.trial.decisionId, 'dismiss').catch(() => {});
      remember(id, [on ? 'A person wants to check each run again' : 'A person let it run on its own']);
      return next;
    },
    /** Stops or resumes its schedule; asking it still wakes it either way. */
    pause(id: string, on: boolean) {
      const bot = get(id);
      // Resuming counts from now, so a Bot paused for a week does not wake the moment it is let go.
      const next = bots.put({ ...bot, paused: on || undefined, lastWakeAt: on ? bot.lastWakeAt : Date.now() });
      remember(id, [on ? 'A person paused its schedule' : 'A person resumed its schedule']);
      return next;
    },
    sayBack(id: string) {
      const bot = get(id);
      if (busy(id)) throw new HttpError(409, `${bot.name} is still working`);
      bots.put({ ...bot, lastWakeAt: Date.now() });
      return lead(get(id), 'Say your job back to me before you start.', undefined, 'restate');
    },
    /**
     * Forgets it. Its reports and questions go with it, since nobody is left to read or act on
     * them; a finished change waiting for review stays, because merging it still works.
     */
    remove(id: string) {
      const left = open(id).filter(d => d.kind !== 'approve');
      bots.delete(id);
      for (const d of left) void inbox.resolve(d.id, d.kind === 'read' ? 'ack' : 'dismiss').catch(() => {});
    },
    wake,
    /** Wakes every Bot whose interval has passed and that is not already waiting on you. */
    tick(now = Date.now()) {
      for (const bot of bots.all()) {
        if (!bot.intervalMinutes || bot.paused || busy(bot.id) || open(bot.id).length >= MAX_OPEN_DECISIONS) continue;
        // While it is earning trust, each run waits until you have looked at the last one.
        if (bot.supervised && waiting(bot.id).length) continue;
        if (now - (bot.lastWakeAt ?? 0) < bot.intervalMinutes * 60_000) continue;
        try {
          wake(bot.id);
        } catch (error) {
          console.error(`Could not wake ${bot.name}:`, error);
          bots.put({ ...bot, lastWakeAt: now });
        }
      }
    },
  };
}
