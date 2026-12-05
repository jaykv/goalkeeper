import { HttpError, requireString, type ServerSetup } from '@goalkeeper/sdk/server';
import { StoreService } from '../store/api.ts';
import { InboxService } from './api.ts';
import { createInbox } from './service.ts';

const setup: ServerSetup = ctx => {
  const inbox = createInbox(ctx.use(StoreService), ctx.hooks);
  ctx.provide(InboxService, inbox);
  const timer = setInterval(() => inbox.wakeDue(), 60_000);
  ctx.onDispose(() => clearInterval(timer));
  ctx.route('GET', '/decisions', () => inbox.list());
  ctx.route('POST', '/decisions/:id/snooze', ({ params, body }) => {
    if (typeof body?.until !== 'number') throw new HttpError(400, '"until" is required');
    return inbox.snooze(params.id!, body.until);
  });
  ctx.route('POST', '/decisions/:id', ({ params, body }) => inbox.resolve(params.id!, requireString(body, 'resolution')));
};
export default setup;
