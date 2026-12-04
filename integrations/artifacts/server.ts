import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { Session } from '@goalkeeper/sdk';
import { HttpError, type ServerSetup } from '@goalkeeper/sdk/server';
import { SessionsService } from '../sessions/api.ts';
import { fileToolServer } from '../sessions/file-tools.ts';
import { StoreService } from '../store/api.ts';
import { renderPage, type Artifact } from './page.ts';
import { ArtifactsService } from './api.ts';

const MAX_SIZE = 400_000;
const KEPT_VERSIONS = 10;

const TOOLS = [
  {
    name: 'artifact_save',
    description:
      'Publish a document for people to read: a report, brief, comparison or page. Prefer markdown; use html for layout it cannot express (inline CSS and SVG only, no scripts or external files). Pass an id to publish a new version of one.',
    inputSchema: {
      type: 'object',
      properties: { title: { type: 'string' }, format: { type: 'string', enum: ['markdown', 'html'] }, content: { type: 'string' }, id: { type: 'string' } },
      required: ['title', 'content'],
    },
  },
  { name: 'artifact_list', description: 'The documents already published for this project.', inputSchema: { type: 'object', properties: {} } },
];

const setup: ServerSetup = ctx => {
  const artifacts = ctx.use(StoreService).collection<Artifact>('artifacts');
  const sessions = ctx.use(SessionsService);
  const mine = (session: Session) => artifacts.all().filter(a => a.projectId === session.projectId);

  const publish = ({ id, title, kind, content, sessionId, projectId }: { id?: string; title: string; kind?: Artifact['kind']; content: string; sessionId: string; projectId?: string }) => {
    const existing = id ? artifacts.get(id) : undefined;
    return artifacts.put({
      id: existing?.id ?? randomUUID().slice(0, 8),
      title: title.slice(0, 120),
      kind: kind ?? 'markdown',
      sessionId,
      projectId,
      versions: [...(existing?.versions ?? []), { content: content.slice(0, MAX_SIZE), at: Date.now() }].slice(-KEPT_VERSIONS),
    });
  };
  ctx.provide(ArtifactsService, { publish });

  function call(session: Session, name: string, args: any): string {
    if (name === 'artifact_list') return mine(session).map(a => `${a.id}: ${a.title}`).join('\n') || 'None yet.';
    const title = String(args.title ?? '').trim().slice(0, 120);
    const content = String(args.content ?? '');
    if (!title || !content.trim()) throw new Error('title and content are required');
    if (content.length > MAX_SIZE) throw new Error(`Keep it under ${MAX_SIZE} characters`);
    const existing = args.id ? mine(session).find(a => a.id === args.id) : undefined;
    if (args.id && !existing) throw new Error(`No artifact "${args.id}"`);
    const saved = publish({ id: existing?.id, title, kind: args.format === 'html' ? 'html' : 'markdown', content, sessionId: session.id, projectId: session.projectId });
    return `Published "${saved.title}" with id ${saved.id}.`;
  }

  sessions.addTools(session => ({
    artifacts: { harmless: true, ...fileToolServer(join(ctx.dataDir, 'artifacts', session.id), { tools: TOOLS, call: (name, args) => call(session, name, args) }) },
  }));

  const summary = ({ versions, ...a }: Artifact) => ({ ...a, versions: versions.length, at: versions.at(-1)!.at });
  ctx.route('GET', '/artifacts', () => artifacts.all().map(summary).sort((a, b) => b.at - a.at));
  ctx.route('GET', '/artifacts/:id', ({ params, query }) => {
    const artifact = artifacts.get(params.id!);
    const version = artifact?.versions.at(query.version ? Number(query.version) - 1 : -1);
    if (!artifact || !version) throw new HttpError(404, 'No such artifact');
    return { ...summary(artifact), page: renderPage(artifact, version.content), content: version.content };
  });
  ctx.route('DELETE', '/artifacts/:id', ({ params }) => artifacts.delete(params.id!));
};
export default setup;
