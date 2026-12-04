import { randomUUID } from 'node:crypto';
import type { Project } from '@goalkeeper/sdk';
import { HttpError, requireString, type ServerSetup } from '@goalkeeper/sdk/server';
import { ReposService, type Repo } from '../repos/api.ts';
import { SessionHook, SessionsService } from '../sessions/api.ts';
import { StoreService } from '../store/api.ts';
import { ProjectsService, type Projects } from './api.ts';

const setup: ServerSetup = ctx => {
  const projects = ctx.use(StoreService).collection<Project>('projects');
  const repos = ctx.use(ReposService);
  const sessions = ctx.use(SessionsService);
  const get = (id: string) => {
    const project = projects.get(id);
    if (!project) throw new HttpError(404, 'No such project');
    return project;
  };
  const reposOf = (id: string): Repo[] => get(id).repoIds.flatMap(repoId => repos.list().filter(r => r.id === repoId));
  const service: Projects = { list: () => projects.all().sort((a, b) => a.createdAt - b.createdAt), get, repos: reposOf };
  ctx.provide(ProjectsService, service);

  // Every session knows its project: the one asked for, its parent's, or the only one with its repository.
  ctx.before(
    SessionHook,
    input => {
      // A project deleted since it was chosen must not stop the work.
      if (input.projectId && !projects.get(input.projectId)) input = { ...input, projectId: undefined };
      const holding = projects.all().filter(p => p.repoIds.includes(input.repoId));
      const projectId = input.projectId ?? (input.parentId ? sessions.get(input.parentId).projectId : undefined) ?? (holding.length === 1 ? holding[0]!.id : undefined);
      if (input.projectId && !get(input.projectId).repoIds.includes(input.repoId)) throw new HttpError(400, 'That repository is not part of this project');
      return { ...input, projectId };
    },
    { priority: -100 },
  );

  sessions.addContext(session => {
    const project = session.projectId ? projects.get(session.projectId) : undefined;
    if (!project) return '';
    const others = reposOf(project.id).filter(r => r.id !== session.repoId);
    return [
      `# Project: ${project.name}`,
      `Its goal: ${project.goal}`,
      others.length > 0 &&
        `It also spans these repositories. You work only in your own copy; read these for reference and do not change them:\n${others.map(r => `- ${r.name}: ${r.path}`).join('\n')}`,
    ]
      .filter(Boolean)
      .join('\n');
  }, 'Project');

  function draft(body: any, existing?: Project): Project {
    const repoIds: unknown = body.repoIds ?? existing?.repoIds;
    if (!Array.isArray(repoIds) || !repoIds.length) throw new HttpError(400, 'Pick at least one repository');
    const known = [...new Set(repoIds.map(id => repos.get(String(id)).id))];
    const names = known.map(id => repos.get(id).name);
    // Bots name a repository when they delegate, so the names must tell them apart.
    if (new Set(names).size !== names.length) throw new HttpError(400, 'Two of those repositories have the same name');
    return {
      id: existing?.id ?? randomUUID(),
      name: requireString({ name: body.name ?? existing?.name }, 'name'),
      goal: requireString({ goal: body.goal ?? existing?.goal }, 'goal'),
      repoIds: known,
      createdAt: existing?.createdAt ?? Date.now(),
    };
  }

  ctx.route('GET', '/projects', () => service.list());
  ctx.route('POST', '/projects', ({ body }) => projects.put(draft(body)));
  ctx.route('POST', '/projects/:id', ({ params, body }) => projects.put(draft(body, get(params.id!))));
  ctx.route('DELETE', '/projects/:id', ({ params }) => projects.delete(get(params.id!).id));
};
export default setup;
