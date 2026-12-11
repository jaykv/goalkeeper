import { randomUUID } from 'node:crypto';
import { HttpError, requireString, type ServerSetup } from '@goalkeeper/sdk/server';
import { DecisionHook, InboxService } from '../needs-you/api.ts';
import { MergeHook, ReposService } from '../repos/api.ts';
import { SessionsService, ToolCallHook, TurnHook } from '../sessions/api.ts';
import { StoreService } from '../store/api.ts';
import { PrinciplesService } from './api.ts';
import { applies, briefing, glob, KINDS, type Principle } from './rules.ts';

const setup: ServerSetup = ctx => {
  const store = ctx.use(StoreService).collection<Principle>('principles');
  const sessions = ctx.use(SessionsService);
  const repos = ctx.use(ReposService);
  ctx.use(InboxService);
  const all = (projectId?: string) => store.all().filter(p => applies(p, projectId)).sort((a, b) => a.createdAt - b.createdAt);

  // Prepended, so it is the first thing every agent reads, reviewers and Bots included.
  ctx.before(TurnHook, turn => ({ ...turn, instructions: [briefing(all(turn.session.projectId)), turn.instructions].filter(Boolean).join('\n\n') }), { priority: -50 });

  ctx.before(
    ToolCallHook,
    ({ session, tool, input }) => {
      const subject = `${tool} ${JSON.stringify(input)}`;
      const broken = all(session.projectId).find(p => p.kind === 'forbid' && new RegExp(p.pattern!, 'i').test(subject));
      if (broken) throw new Error(`Not allowed here: ${broken.text}`);
    },
    { priority: -50 },
  );

  /** The protected files a session's branch changes. */
  function trespass(workdir: string) {
    const session = sessions.list().find(s => s.workdir === workdir);
    if (!session) return undefined;
    const rules = all(session.projectId).filter(p => p.kind === 'protect');
    if (!rules.length) return undefined;
    const changed = repos.changed(workdir, session.baseSha);
    for (const rule of rules) {
      const files = changed.filter(file => glob(rule.pattern!).test(file));
      if (files.length) return { rule, files };
    }
    return undefined;
  }

  // Checked on what is actually in the branch, so no command spelling gets around it.
  ctx.before(MergeHook, ({ workdir }) => {
    const found = trespass(workdir);
    if (found) throw new HttpError(409, `This changes protected files (${found.files.slice(0, 5).join(', ')}): ${found.rule.text}`);
  });
  ctx.before(DecisionHook, decision => {
    const workdir = decision.action?.payload.workdir;
    const found = workdir ? trespass(workdir) : undefined;
    if (!found) return;
    return { ...decision, evidence: [...(decision.evidence ?? []), { label: 'Protected', value: `${found.files.join(', ')}: merging will be refused. ${found.rule.text}` }] };
  });

  ctx.provide(PrinciplesService, {
    list: all,
    add: (text, projectId) => store.put({ id: randomUUID(), kind: 'principle', text, projectId, createdAt: Date.now() }),
    remove: id => store.delete(id),
  });

  ctx.route('GET', '/principles', () => all().concat(store.all().filter(p => p.projectId)));
  ctx.route('POST', '/principles', ({ body }) => {
    const kind = KINDS.find(k => k === body.kind);
    if (!kind) throw new HttpError(400, `kind is one of ${KINDS.join(', ')}`);
    const pattern = kind === 'forbid' || kind === 'protect' ? requireString(body, 'pattern') : undefined;
    if (kind === 'forbid') {
      try {
        new RegExp(pattern!);
      } catch {
        throw new HttpError(400, 'The pattern is not a regular expression');
      }
    }
    return store.put({ id: randomUUID(), kind, text: requireString(body, 'text'), pattern, projectId: body.projectId || undefined, locked: kind === 'principle' || kind === 'goal' ? body.locked === true || undefined : undefined, createdAt: Date.now() });
  });
  ctx.route('POST', '/principles/:id/lock', ({ params, body }) => {
    const found = store.get(params.id!);
    if (!found) throw new HttpError(404, 'No such principle');
    if (found.kind === 'forbid' || found.kind === 'protect') throw new HttpError(409, 'Rules are always locked');
    return store.put({ ...found, locked: body?.locked === true || undefined });
  });
  ctx.route('DELETE', '/principles/:id', ({ params }) => store.delete(params.id!));
};
export default setup;
