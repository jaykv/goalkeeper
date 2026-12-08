import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { Session } from '@goalkeeper/sdk';
import { HttpError, requireString, type ServerSetup } from '@goalkeeper/sdk/server';
import { InboxService, ResolveHook } from '../needs-you/api.ts';
import { SessionsService, TurnHook } from '../sessions/api.ts';
import { fileToolServer } from '../sessions/file-tools.ts';
import { StoreService } from '../store/api.ts';
import { KnowledgeSearchHook, KnowledgeService, type Hit } from './api.ts';
import { applies, brief, expandPlaybook, tokens, type Note, type Usage } from './brief.ts';
import { rank, words } from './search.ts';

export { applies, expandPlaybook, type Note } from './brief.ts';

type Scope = Pick<Session, 'id' | 'repoId' | 'projectId'>;

/** A question agents asked and found nothing for. */
interface Gap {
  id: string;
  query: string;
  repoId: string;
  projectId?: string;
  sessionIds: string[];
  decisionId?: string;
}

/** Asked in this many separate sessions, a gap goes to Needs you. */
const GAP_SESSIONS = 2;
const NOBODY = 'nobody';

const TOOLS = [
  {
    name: 'knowledge_search',
    description: 'Search the notes and playbooks people keep for agents working here, and any search sources they connected. Use it before guessing how something is done here.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
  },
  {
    name: 'knowledge_read',
    description: 'Read a note or playbook in full, by its title.',
    inputSchema: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] },
  },
];

const setup: ServerSetup = ctx => {
  const store = ctx.use(StoreService);
  const notes = store.collection<Note>('knowledge');
  /** Kept apart from the notes, so a universe carries what people wrote and not how often it was read. */
  const usage = store.collection<Usage>('knowledge-usage');
  const sessions = ctx.use(SessionsService);
  const inbox = ctx.optional(InboxService);
  const gaps = store.collection<Gap>('knowledge-gaps');

  const count = (id: string, what: 'briefed' | 'found' | 'called') => {
    const was = usage.get(id) ?? { id, briefed: 0, found: 0, called: 0 };
    usage.put({ ...was, [what]: was[what] + 1, lastAt: Date.now() });
  };
  const here = (scope: Pick<Session, 'repoId' | 'projectId'>) => notes.all().filter(n => applies(n, scope));

  sessions.addContext(session => brief(notes.all(), session).text, 'Knowledge');
  ctx.before(TurnHook, turn => {
    for (const note of brief(notes.all(), turn.session).full) count(note.id, 'briefed');
  });
  // "/playbook-name what to do" runs a playbook.
  sessions.addCommands(({ repoId, session }) =>
    here(session ?? { repoId })
      .filter(n => n.kind === 'playbook' && /^[\w-]+$/.test(n.title))
      .map(n => ({
        name: n.title,
        description: n.body.split('\n').find(l => l.trim())?.trim().slice(0, 160) ?? 'A playbook',
        from: 'Playbooks',
        expand: (rest: string) => {
          count(n.id, 'called');
          return `${n.body}\n\n${rest}`.trim();
        },
      })),
  );

  async function search(query: string, session: Scope): Promise<Hit[]> {
    const own = rank(here(session), query).map(
      (r): Hit => ({ title: r.doc.kind === 'playbook' ? `/${r.doc.title}` : r.doc.title, text: r.excerpt, source: 'Knowledge', score: r.score, noteId: r.doc.id, match: 'words' }),
    );
    const { hits } = await ctx.hooks.filter(KnowledgeSearchHook, { query, session, hits: own });
    return [...hits].sort((a, b) => b.score - a.score).slice(0, 8);
  }

  async function call(session: Session, name: string, args: any): Promise<string> {
    if (name === 'knowledge_search') {
      const query = String(args.query ?? '').trim();
      if (!query) throw new Error('query is required');
      const hits = await search(query, session);
      hits.forEach(h => h.noteId && count(h.noteId, 'found'));
      if (!hits.length) missed(query, session);
      if (!hits.length) return 'Nothing found. Nobody has written this down here yet.';
      return `${hits.map((h, i) => `${i + 1}. ${h.title} (${h.source}${h.url ? `, ${h.url}` : ''})\n${h.text}`).join('\n\n')}\n\nRead a note in full with knowledge_read.`;
    }
    const title = String(args.title ?? '').replace(/^!/, '').trim().toLowerCase();
    const note = here(session).find(n => n.title.toLowerCase() === title);
    if (!note) throw new Error(`No note called "${args.title}". Search with knowledge_search.`);
    count(note.id, 'found');
    return note.body;
  }

  /** The same question, however it is worded, asked again by another session, is worth a person's answer. */
  function missed(query: string, session: Session) {
    const key = [...new Set(words(query))].sort().join(' ');
    if (!key || session.hidden) return;
    const id = `${session.repoId}:${session.projectId ?? ''}:${key}`.slice(0, 200);
    const was = gaps.get(id) ?? { id, query, repoId: session.repoId, projectId: session.projectId, sessionIds: [] };
    if (was.sessionIds.includes(session.id)) return;
    const gap = { ...was, query, sessionIds: [...was.sessionIds, session.id].slice(-10) };
    if (inbox && !gap.decisionId && gap.sessionIds.length >= GAP_SESSIONS) {
      gap.decisionId = inbox.add({
        kind: 'choose',
        title: `Agents keep asking: “${query.slice(0, 80)}”`,
        detail: `${gap.sessionIds.length} sessions searched knowledge for this and found nothing. Answer in a line or two and it becomes a note they look up next time.`,
        sessionId: session.id,
        options: [{ id: NOBODY, label: 'Nobody needs to know this' }],
        evidence: [{ label: 'Asked in', value: `${gap.sessionIds.length} sessions` }],
      }).id;
    }
    gaps.put(gap);
  }
  ctx.after(ResolveHook, decision => {
    const gap = gaps.all().find(g => g.decisionId === decision.id);
    const answer = decision.resolution?.trim();
    if (!gap || !answer || answer === NOBODY || answer === 'dismiss') return;
    notes.put(draft({ title: gap.query.slice(0, 120), body: answer, reach: 'lookup', repoId: gap.repoId, projectId: gap.projectId }));
  });

  sessions.addTools(session => ({
    knowledge: { harmless: true, ...fileToolServer(join(ctx.dataDir, 'knowledge-tools', session.id), { tools: TOOLS, call: (name, args) => call(session, name, args) }) },
  }));

  ctx.provide(KnowledgeService, {
    setPlaybook(title, body, repoId) {
      const existing = notes.all().find(n => n.kind === 'playbook' && n.title === title && n.repoId === repoId);
      const now = Date.now();
      notes.put({ id: existing?.id ?? randomUUID(), kind: 'playbook', title, body, repoId, origin: 'dream', createdAt: existing?.createdAt ?? now, updatedAt: now });
    },
    notes: () => notes.all(),
  });

  function draft(body: any, was?: Note): Note {
    const kind = (body.kind ?? was?.kind) === 'playbook' ? 'playbook' : 'note';
    const title = requireString({ title: body.title ?? was?.title }, 'title').trim();
    if (kind === 'playbook' && !/^[\w-]+$/.test(title)) throw new HttpError(400, 'A playbook name is letters, numbers and dashes, so it can be called with !name');
    const scoped = (key: 'repoId' | 'projectId') => (key in body ? body[key] || undefined : was?.[key]);
    const now = Date.now();
    return {
      id: was?.id ?? randomUUID(),
      kind,
      title,
      body: requireString({ body: body.body ?? was?.body }, 'body'),
      repoId: scoped('repoId'),
      projectId: scoped('projectId'),
      reach: kind === 'note' && (body.reach ?? was?.reach) === 'lookup' ? 'lookup' : undefined,
      origin: was?.origin ?? 'person',
      createdAt: was?.createdAt ?? now,
      updatedAt: now,
    };
  }

  ctx.route('GET', '/knowledge', () => notes.all().map(n => ({ ...n, usage: usage.get(n.id) })));
  ctx.route('POST', '/knowledge', ({ body }) => notes.put(draft(body)));
  ctx.route('POST', '/knowledge/:id', ({ params, body }) => {
    const was = notes.get(params.id!);
    if (!was) throw new HttpError(404, 'No such note');
    return notes.put(draft(body, was));
  });
  ctx.route('DELETE', '/knowledge/:id', ({ params }) => {
    usage.delete(params.id!);
    return notes.delete(params.id!);
  });

  /** Everything an agent starting here would be told, by where it comes from, without starting one. */
  ctx.route('GET', '/knowledge/briefing', ({ query }) => {
    const scope = { repoId: query.repoId ?? '', projectId: query.projectId || undefined };
    const session = { id: 'preview', title: 'Preview', mode: 'normal', status: 'complete', activity: '', runner: '', createdAt: 0, updatedAt: 0, workdir: '', branch: '', baseSha: '', ...scope } as Session;
    const own = brief(notes.all(), scope);
    const parts = sessions.briefing(session).map(p => ({ ...p, tokens: tokens(p.text.length) }));
    return {
      parts,
      tokens: parts.reduce((sum, p) => sum + p.tokens, 0),
      knowledge: { full: own.full.map(n => n.id), named: own.named.map(n => ({ id: n.note.id, why: n.why })), limit: own.limit },
    };
  });
  /** Questions agents searched for and found nothing, most asked first. */
  ctx.route('GET', '/knowledge/gaps', () =>
    gaps
      .all()
      .map(g => ({ id: g.id, query: g.query, repoId: g.repoId, projectId: g.projectId, sessions: g.sessionIds.length, asked: !!g.decisionId }))
      .sort((a, b) => b.sessions - a.sessions)
      .slice(0, 20),
  );
  /** What an agent's search would turn up here. */
  ctx.route('GET', '/knowledge/search', async ({ query }) =>
    search(String(query.q ?? ''), { id: 'preview', repoId: query.repoId ?? '', projectId: query.projectId || undefined }),
  );
};
export default setup;
