import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { Session } from '@goalkeeper/sdk';
import { HttpError, requireString, type ServerSetup } from '@goalkeeper/sdk/server';
import { InboxService, ResolveHook } from '../needs-you/api.ts';
import type { Principle } from '../principles/rules.ts';
import { SessionsService, TurnHook, type ToolServer } from '../sessions/api.ts';
import { fileToolServer } from '../sessions/file-tools.ts';
import { StoreService } from '../store/api.ts';
import { answerText, ASK_LEVELS, fingerprint, pickedLabel, tasteBrief, type Fork, type Taste, type TasteSettings } from './forks.ts';

/** More than this many unanswered at once, and the agent is told to decide some itself. */
const OPEN_PER_SESSION = 3;
const PASS = 'dismiss';

const TOOLS = [
  {
    name: 'fork_ask',
    description:
      'Ask the person you work for to choose at a fork in the implementation: a choice where reasonable people would go different ways. It returns at once; keep working on whatever does not depend on the answer.',
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string', description: 'The choice, in one line: "Store drafts in the database or in local storage?"' },
        why: { type: 'string', description: 'Why it matters here, in a sentence or two.' },
        options: {
          type: 'array',
          minItems: 2,
          maxItems: 4,
          items: { type: 'object', properties: { label: { type: 'string' }, tradeoff: { type: 'string', description: 'What it costs and buys, in a line.' } }, required: ['label'] },
        },
        lean: { type: 'number', description: 'The option you would pick on your own, counted from 0.' },
        because: { type: 'string', description: 'Why you lean that way.' },
      },
      required: ['question', 'options', 'lean'],
    },
  },
  {
    name: 'fork_check',
    description: 'Answers the person has given to your forks since you last checked.',
    inputSchema: { type: 'object', properties: {} },
  },
];

const setup: ServerSetup = ctx => {
  const store = ctx.use(StoreService);
  const forks = store.collection<Fork>('forks');
  const tastes = store.collection<Taste>('taste');
  const settings = store.collection<TasteSettings>('taste-settings');
  const principles = store.collection<Principle>('principles');
  const sessions = ctx.use(SessionsService);
  const inbox = ctx.use(InboxService);

  const asks = () => settings.get('settings')?.asks ?? 'sometimes';
  const principleText = (id: string) => principles.get(id)?.text;
  const byAge = <T extends { createdAt: number }>(list: T[]) => [...list].sort((a, b) => b.createdAt - a.createdAt);
  /** Machinery sessions (builders, restatements) have no one to ask. */
  const asking = (session: Session) => !session.hidden;

  sessions.addContext(session => tasteBrief(byAge(tastes.all()).reverse(), asks(), principleText, asking(session)), 'Your taste');

  function ask(session: Session, args: any): string {
    const question = String(args.question ?? '').trim().slice(0, 200);
    if (!question) throw new Error('question is required');
    const given: any[] = Array.isArray(args.options) ? args.options : [];
    const options = given
      .map((o, i) => ({ id: `o${i}`, label: String(o?.label ?? o ?? '').trim().slice(0, 120), tradeoff: o?.tradeoff ? String(o.tradeoff).trim().slice(0, 300) : undefined }))
      .filter(o => o.label);
    if (options.length < 2 || options.length > 4) throw new Error('Give 2 to 4 options');
    const leanAt = Number(args.lean);
    if (!Number.isInteger(leanAt) || !options[leanAt]) throw new Error(`lean is the number of the option you would pick, 0 to ${options.length - 1}`);
    const mine = forks.all().filter(f => f.sessionId === session.id);
    if (mine.filter(f => !f.answer).length >= OPEN_PER_SESSION) throw new Error(`${OPEN_PER_SESSION} forks already wait on the person. Decide this one yourself, take your lean, and say so in your summary.`);
    const repeat = mine.find(f => f.question.toLowerCase() === question.toLowerCase());
    if (repeat) return repeat.answer ? answerText(repeat) : 'You asked that already; it still waits on them.';
    const fork: Fork = {
      id: randomUUID().slice(0, 8),
      sessionId: session.id,
      repoId: session.repoId,
      projectId: session.projectId,
      botId: session.botId,
      question,
      why: args.why ? String(args.why).trim().slice(0, 600) : undefined,
      options,
      lean: options[leanAt]!.id,
      because: args.because ? String(args.because).trim().slice(0, 400) : undefined,
      createdAt: Date.now(),
    };
    const detail = [
      fork.why,
      options.map(o => `- **${o.label}**${o.id === fork.lean ? ' (the agent leans here)' : ''}${o.tradeoff ? `: ${o.tradeoff}` : ''}`).join('\n'),
      fork.because && `The agent leans to “${options[leanAt]!.label}” because ${fork.because.replace(/^because\s+/i, '')}`,
    ]
      .filter(Boolean)
      .join('\n\n');
    fork.decisionId = inbox.add({
      kind: 'choose',
      title: `Fork: ${question}`,
      detail,
      sessionId: session.id,
      botId: session.botId,
      options: options.map(o => ({ id: o.id, label: o.label, recommended: o.id === fork.lean || undefined })),
      evidence: [{ label: 'Session', value: session.title }],
    }).id;
    forks.put(fork);
    return `Asked (fork ${fork.id}). Keep working on what does not depend on it, and call fork_check before you build on this choice.`;
  }

  /** Answers the agent has not been told yet, marked told. */
  function collect(sessionId: string): string[] {
    const ready = forks.all().filter(f => f.sessionId === sessionId && f.answer && !f.delivered);
    for (const f of ready) forks.put({ ...f, delivered: true });
    return ready.map(answerText);
  }

  sessions.addTools((session): Record<string, ToolServer> =>
    asking(session)
      ? {
          forks: {
            harmless: true,
            ...fileToolServer(join(ctx.dataDir, 'fork-tools', session.id), {
              tools: TOOLS,
              call: (name, args) => {
                if (name === 'fork_ask') return ask(sessions.get(session.id), args);
                const told = collect(session.id);
                const open = forks.all().filter(f => f.sessionId === session.id && !f.answer).length;
                return [...told, told.length ? '' : 'No new answers.', open ? `${open} still waiting on them.` : ''].filter(Boolean).join('\n');
              },
            }),
          },
        }
      : {},
  );

  // The person answered: the agent hears it now if it is idle, otherwise from fork_check or when its turn ends.
  // (No tool.result hook: that would put hooks on every tool call of every agent.)
  ctx.after(ResolveHook, decision => {
    const fork = forks.all().find(f => f.decisionId === decision.id);
    const said = decision.resolution?.trim();
    if (!fork || fork.answer || !said) return;
    const optionId = fork.options.some(o => o.id === said) ? said : undefined;
    const passed = said === PASS;
    forks.put({ ...fork, answer: { optionId, words: optionId || passed ? undefined : said.slice(0, 2000), passed: passed || undefined, differed: !passed && optionId !== fork.lean, at: Date.now() } });
    deliver(fork.sessionId);
  });
  ctx.after(TurnHook, session => deliver(session.id));

  function deliver(sessionId: string) {
    const session = sessions.list().find(s => s.id === sessionId);
    if (!session || session.status === 'working') return;
    const told = collect(sessionId);
    if (!told.length) return;
    try {
      sessions.send(sessionId, told.join('\n'), true);
    } catch (error) {
      console.error('Telling a session its fork answer:', (error as Error).message);
    }
  }

  ctx.route('GET', '/taste', () => {
    const all = byAge(forks.all());
    const sessionTitle = (id: string) => sessions.list().find(s => s.id === id)?.title;
    return {
      asks: asks(),
      tastes: byAge(tastes.all()).map(t => ({ ...t, leansAwayText: t.leansAway && principleText(t.leansAway) })),
      forks: all.slice(0, 50).map(f => ({ ...f, sessionTitle: sessionTitle(f.sessionId), picked: pickedLabel(f) })),
      fingerprint: fingerprint(all),
      defaults: principles.all().filter(p => (p.kind === 'principle' || p.kind === 'goal') && !p.locked).map(p => ({ id: p.id, text: p.text })),
    };
  });
  ctx.route('POST', '/taste/settings', ({ body }) => {
    const level = ASK_LEVELS.find(l => l === body?.asks);
    if (!level) throw new HttpError(400, `asks is one of ${ASK_LEVELS.join(', ')}`);
    return settings.put({ id: 'settings', asks: level });
  });
  ctx.route('POST', '/taste', ({ body }) => {
    const text = requireString(body, 'text').trim().slice(0, 500);
    let leansAway: string | undefined;
    if (body.leansAway) {
      const p = principles.get(String(body.leansAway));
      if (!p) throw new HttpError(404, 'No such principle');
      if (p.locked || p.kind === 'forbid' || p.kind === 'protect') throw new HttpError(409, 'That one is locked by the organization; nobody’s taste can lean away from it.');
      leansAway = p.id;
    }
    let fromFork: string | undefined;
    if (body.fromFork) {
      const fork = forks.get(String(body.fromFork));
      if (!fork?.answer) throw new HttpError(409, 'That fork has no answer yet');
      fromFork = fork.id;
    }
    const taste = tastes.put({ id: randomUUID().slice(0, 8), text, leansAway, fromFork, createdAt: Date.now() });
    if (fromFork) forks.put({ ...forks.get(fromFork)!, tasteId: taste.id });
    return taste;
  });
  ctx.route('DELETE', '/taste/:id', ({ params }) => {
    const taste = tastes.get(params.id!);
    if (taste?.fromFork) {
      const fork = forks.get(taste.fromFork);
      if (fork) forks.put({ ...fork, tasteId: undefined });
    }
    return tastes.delete(params.id!);
  });
};
export default setup;
