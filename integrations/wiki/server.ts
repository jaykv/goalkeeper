import { HttpError, type ServerSetup } from '@goalkeeper/sdk/server';
import { ReposService } from '../repos/api.ts';
import { lastReply, SessionsService, TurnHook } from '../sessions/api.ts';
import { StoreService } from '../store/api.ts';

export interface Wiki {
  /** The repository id. */
  id: string;
  sessionId: string;
  pages: { title: string; body: string }[];
  generatedAt?: number;
}

/** One page per top-level "# " heading, ignoring headings inside code fences. */
export function splitPages(markdown: string): Wiki['pages'] {
  const pages: Wiki['pages'] = [];
  let fenced = false;
  for (const line of markdown.split('\n')) {
    if (line.startsWith('```')) fenced = !fenced;
    if (!fenced && line.startsWith('# ')) pages.push({ title: line.slice(2).trim(), body: '' });
    else if (pages.length) pages.at(-1)!.body += `${line}\n`;
  }
  return pages;
}

const setup: ServerSetup = ctx => {
  const wikis = ctx.use(StoreService).collection<Wiki>('wikis');
  const sessions = ctx.use(SessionsService);
  const repos = ctx.use(ReposService);
  sessions.registerMode({
    id: 'wiki',
    label: 'Wiki',
    readOnly: true,
    instructions:
      'Document this repository for a new engineer. Write a few pages, each starting with a "# Title" line: overview, architecture (with a small plain-text diagram in a code block, boxes and arrows drawn with characters), main flows, how to run and test. Cite files. Reply with the pages only.',
  });
  ctx.after(TurnHook, session => {
    if (session.mode !== 'wiki' || session.status !== 'complete') return;
    const wiki = wikis.get(session.repoId);
    const pages = splitPages(lastReply(sessions.events(session.id)));
    if (wiki && pages.length) wikis.put({ ...wiki, sessionId: session.id, pages, generatedAt: Date.now() });
  });
  ctx.route('GET', '/wiki/:repoId', ({ params }) => wikis.get(params.repoId!) ?? { id: params.repoId, pages: [] });
  ctx.route('POST', '/wiki/:repoId', ({ params, body }) => {
    const repo = repos.get(params.repoId!);
    const current = wikis.get(repo.id);
    if (current && sessions.list().some(s => s.id === current.sessionId && s.status === 'working')) {
      throw new HttpError(409, 'The wiki is already being written');
    }
    const session = sessions.create({
      prompt: `Write the wiki for ${repo.name}.`,
      repoId: repo.id,
      runner: body.runner || undefined,
      mode: 'wiki',
      title: `Wiki: ${repo.name}`,
    });
    wikis.put({ id: repo.id, sessionId: session.id, pages: current?.pages ?? [], generatedAt: current?.generatedAt });
    return session;
  });
};
export default setup;
