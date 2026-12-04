import { requireString, type ServerSetup } from '@goalkeeper/sdk/server';
import { StoreService } from '../store/api.ts';
import { InboxService } from './api.ts';
import { createInbox } from './service.ts';

const setup: ServerSetup = ctx => {
  const inbox = createInbox(ctx.use(StoreService), ctx.hooks);
  ctx.provide(InboxService, inbox);
  ctx.route('GET', '/decisions', () => inbox.list());
  ctx.route('POST', '/decisions/:id', ({ params, body }) => inbox.resolve(params.id!, requireString(body, 'resolution')));
};
export default setup;
