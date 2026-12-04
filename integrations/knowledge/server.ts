import { randomUUID } from 'node:crypto';
import { requireString, type ServerSetup } from '@goalkeeper/sdk/server';
import { SessionsService } from '../sessions/api.ts';
import { StoreService } from '../store/api.ts';
import { KnowledgeService } from './api.ts';

export interface Note {
  id: string;
  kind: 'note' | 'playbook';
  title: string;
  body: string;
  repoId?: string;
}

/** "!name rest" becomes the playbook's text followed by the rest. */
export function expandPlaybook(prompt: string, notes: Note[]): string {
  const match = /^!([\w-]+)\s*([\s\S]*)$/.exec(prompt);
  const playbook = match && notes.find(n => n.kind === 'playbook' && n.title === match[1]);
  return playbook ? `${playbook.body}\n\n${match![2]}`.trim() : prompt;
}

const setup: ServerSetup = ctx => {
  const notes = ctx.use(StoreService).collection<Note>('knowledge');
  const sessions = ctx.use(SessionsService);
  sessions.addContext(session =>
    notes
      .all()
      .filter(n => n.kind === 'note' && (!n.repoId || n.repoId === session.repoId))
      .map(n => `## ${n.title}\n${n.body}`)
      .join('\n\n'),
  );
  sessions.addExpander((prompt, session) => expandPlaybook(prompt, notes.all().filter(n => !n.repoId || n.repoId === session.repoId)));
  ctx.provide(KnowledgeService, {
    setPlaybook(title, body, repoId) {
      const existing = notes.all().find(n => n.kind === 'playbook' && n.title === title && n.repoId === repoId);
      notes.put({ id: existing?.id ?? randomUUID(), kind: 'playbook', title, body, repoId });
    },
  });
  ctx.route('GET', '/knowledge', () => notes.all());
  ctx.route('POST', '/knowledge', ({ body }) =>
    notes.put({
      id: randomUUID(),
      kind: body.kind === 'playbook' ? 'playbook' : 'note',
      title: requireString(body, 'title'),
      body: requireString(body, 'body'),
      repoId: body.repoId || undefined,
    }),
  );
  ctx.route('DELETE', '/knowledge/:id', ({ params }) => notes.delete(params.id!));
};
export default setup;
