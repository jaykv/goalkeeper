import { requireString, type ServerSetup } from '@goalkeeper/sdk/server';
import { StoreService } from '../store/api.ts';
import { ReposService } from './api.ts';
import { createRepos } from './service.ts';

const setup: ServerSetup = ctx => {
  const repos = createRepos(ctx.use(StoreService), ctx.dataDir);
  ctx.provide(ReposService, repos);
  ctx.route('GET', '/repos', () => repos.list());
  ctx.route('POST', '/repos', ({ body }) => repos.add(requireString(body, 'path'), body.previewUrl || undefined, body.setupCommand || undefined));
  ctx.route('DELETE', '/repos/:id', ({ params }) => repos.remove(params.id!));
};
export default setup;
