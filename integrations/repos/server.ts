import { requireString, type ServerSetup } from '@goalkeeper/sdk/server';
import { StoreService } from '../store/api.ts';
import { ReposService } from './api.ts';
import { parseHosts } from './hosts.ts';
import { createRepos } from './service.ts';

const setup: ServerSetup = ctx => {
  const repos = createRepos(ctx.use(StoreService), ctx.dataDir, ctx.hooks);
  ctx.provide(ReposService, repos);
  ctx.route('GET', '/repos', () => repos.list());
  ctx.route('POST', '/repos', ({ body }) => {
    const setup = body.setupCommand || undefined;
    return body.url
      ? repos.clone(requireString(body, 'url'), setup, parseHosts(body.allowedHosts))
      : repos.add(requireString(body, 'path'), body.previewUrl || undefined, setup, parseHosts(body.allowedHosts));
  });
  ctx.route('DELETE', '/repos/:id', ({ params }) => repos.remove(params.id!));
};
export default setup;
