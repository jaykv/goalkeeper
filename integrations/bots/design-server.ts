/** Routes and tools for the Bot designer (see design.ts). */
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { SessionEvent } from '@goalkeeper/sdk';
import { HttpError, type ServerSetup } from '@goalkeeper/sdk/server';
import type { Repos } from '../repos/api.ts';
import { fileToolServer, lastReply, type Sessions } from '../sessions/api.ts';
import { StoreService } from '../store/api.ts';
import type { Bots } from './api.ts';
import { checkDraft, DESIGN_INSTRUCTIONS, DESIGN_MODE, DESIGN_TOOLS, designPrompt, type Designing } from './design.ts';

type Ctx = Parameters<ServerSetup>[0];

export function designer(ctx: Ctx, { sessions, repos, bots }: { sessions: Sessions; repos: Repos; bots: Bots }) {
  const designs = ctx.use(StoreService).collection<Designing>('bot-designs');
  sessions.registerMode({ id: DESIGN_MODE, label: 'Bot designer', readOnly: true, instructions: DESIGN_INSTRUCTIONS });
  const mine = (sessionId: string) => designs.all().find(d => d.sessionId === sessionId);

  async function call(sessionId: string, tool: string, args: any): Promise<string> {
    const design = mine(sessionId);
    if (!design) throw new Error('This session is not designing a Bot');
    if (tool === 'bot_read') {
      const what = String(args.what ?? '');
      const found =
        what === 'repos' ? repos.list().filter(r => !r.hidden).map(r => ({ id: r.id, name: r.name }))
        : what === 'bots' ? bots.list().map(b => ({ name: b.name, goal: b.goal, never: b.never }))
        : what === 'runners' ? sessions.runners().map(r => ({ id: r.id, name: r.label }))
        : undefined;
      if (found === undefined) throw new Error('Read one of: repos, bots, runners');
      return JSON.stringify(found).slice(0, 20_000);
    }
    const draft = checkDraft(args.brief);
    designs.put({ ...design, draft, note: typeof args.note === 'string' ? args.note.slice(0, 1000) : design.note, versions: (design.versions ?? 0) + 1, at: Date.now() });
    return 'The person sees this brief in the New Bot form now. Ask your next question, or say it is ready for them to read and create. Creating it is theirs to do.';
  }
  sessions.addTools((session): Record<string, any> => {
    if (session.mode !== DESIGN_MODE) return {};
    return { bots: { harmless: true, ...fileToolServer(join(ctx.dataDir, 'bot-design', session.id), { tools: DESIGN_TOOLS, call: (name, args) => call(session.id, name, args) }) } };
  });

  /** The interview so far, a turn per message: what you answered, then what it said back (empty while it thinks). */
  const earlier = (events: SessionEvent[]) => {
    const turns: { you?: string; it: string }[] = [];
    let you: string | undefined;
    let it: string[] = [];
    const close = () => (you !== undefined || it.length) && turns.push({ you, it: it.join('\n\n').slice(0, 2000) });
    let first = true;
    for (const e of events) {
      if (e.type === 'user') {
        close();
        // The first message is the designer's own instructions, written for it; every later one is your answer.
        you = first ? undefined : e.text.slice(0, 2000);
        first = false;
        it = [];
      } else if (e.type === 'text') it.push(e.text);
    }
    close();
    return turns;
  };
  const shown = (d: Designing) => {
    const session = sessions.list().find(s => s.id === d.sessionId);
    const status = !session ? 'gone' : session.status === 'working' ? 'thinking' : session.status === 'failed' ? 'failed' : 'ready';
    return { ...d, status, reply: session && status !== 'thinking' ? lastReply(sessions.events(session.id)).slice(0, 4000) : undefined, activity: session?.activity, earlier: session ? earlier(sessions.events(session.id)) : [] };
  };
  const named = (id: string) => {
    const found = designs.get(id);
    if (!found) throw new HttpError(404, 'No such design');
    return found;
  };

  ctx.route('POST', '/bots/design', ({ body }) => {
    const ask = typeof body?.text === 'string' ? body.text.trim().slice(0, 4000) : '';
    if (!ask) throw new HttpError(400, 'Say what you want off your plate');
    const repoId = typeof body.repoId === 'string' && body.repoId ? repos.get(body.repoId).id : undefined;
    const id = randomUUID().slice(0, 8);
    // Written before the session starts, so its first tool call finds the design it belongs to.
    designs.put({ id, sessionId: '', ask, at: Date.now() });
    const session = sessions.create({
      prompt: designPrompt(ask, repoId ? repos.get(repoId).name : undefined),
      repoId: repos.scratch().id,
      mode: DESIGN_MODE,
      title: 'Bot designer',
      hidden: true,
      person: true,
      runner: typeof body.runner === 'string' && body.runner ? body.runner : undefined,
    });
    return shown(designs.put({ ...named(id), sessionId: session.id }));
  });
  ctx.route('GET', '/bots/designs/:id', ({ params }) => shown(named(params.id!)));
  ctx.route('POST', '/bots/designs/:id/messages', ({ params, body }) => {
    const found = shown(named(params.id!));
    if (found.status === 'gone') throw new HttpError(409, 'That designer has gone; start again');
    if (found.status === 'thinking') throw new HttpError(409, 'Still thinking about your last answer');
    const text = typeof body?.text === 'string' ? body.text.trim().slice(0, 4000) : '';
    if (!text) throw new HttpError(400, 'Say something');
    sessions.send(found.sessionId, text, true);
    return shown(named(params.id!));
  });
}
