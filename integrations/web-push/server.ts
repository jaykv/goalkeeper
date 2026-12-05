/**
 * What needs you, as a notification from the browser itself, even with the tab closed. Standard Web
 * Push: this server signs with its own VAPID key, the browser's push service delivers it.
 */
import { createHash } from 'node:crypto';
import type { Decision } from '@goalkeeper/sdk';
import { HttpError, type ServerSetup } from '@goalkeeper/sdk/server';
import { generateVAPIDKeys, sendNotification } from 'web-push';
import { DecisionHook, WakeHook } from '../needs-you/api.ts';
import { StoreService } from '../store/api.ts';

interface Keys {
  id: string;
  publicKey: string;
  privateKey: string;
}

interface Subscriber {
  id: string;
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } };
  label: string;
  createdAt: number;
}

/** What the service worker shows. */
export function payload(decision: Pick<Decision, 'id' | 'kind' | 'title' | 'detail'>) {
  return {
    title: `Needs you: ${decision.title}`.slice(0, 120),
    body: decision.detail.replace(/\s+/g, ' ').trim().slice(0, 200),
    tag: decision.id,
    url: '/needs-you',
  };
}

const idOf = (endpoint: string) => createHash('sha256').update(endpoint).digest('hex').slice(0, 24);

const setup: ServerSetup = ctx => {
  const store = ctx.use(StoreService);
  // Both hold credentials: the private key signs for this server, an endpoint lets anyone push to it.
  const keyring = store.collection<Keys>('web-push-keys', { sealed: true });
  const subscribers = store.collection<Subscriber>('web-push-subscribers', { sealed: true });
  const keys = keyring.get('vapid') ?? keyring.put({ id: 'vapid', ...generateVAPIDKeys() });
  const site = ctx.env('GOALKEEPER_PUBLIC_URL');
  const subject = ctx.env('WEB_PUSH_SUBJECT') || (site?.startsWith('https://') ? site : 'mailto:goalkeeper@localhost');
  const reports = ctx.env('WEB_PUSH_REPORTS') === 'true';

  const push = (subscriber: Subscriber, body: object) =>
    sendNotification(subscriber.subscription, JSON.stringify(body), {
      vapidDetails: { subject, publicKey: keys.publicKey, privateKey: keys.privateKey },
      TTL: 24 * 60 * 60,
      urgency: 'high',
      timeout: 10_000,
    }).catch((error: { statusCode?: number; message: string }) => {
      // The browser unsubscribed or the subscription expired: forget it.
      if (error.statusCode === 404 || error.statusCode === 410) subscribers.delete(subscriber.id);
      else console.error('Web Push:', error.message);
    });

  ctx.route('GET', '/web-push', () => ({
    publicKey: keys.publicKey,
    subscribers: subscribers.all().map(({ id, label, createdAt }) => ({ id, label, createdAt })),
  }));
  ctx.route('POST', '/web-push/subscribers', ({ body }) => {
    const subscription = body.subscription as Subscriber['subscription'] | undefined;
    if (!subscription?.endpoint?.startsWith('https://') || !subscription.keys?.p256dh || !subscription.keys.auth) throw new HttpError(400, 'Not a push subscription');
    const id = idOf(subscription.endpoint);
    subscribers.put({ id, subscription, label: String(body.label ?? 'A browser').slice(0, 80), createdAt: Date.now() });
    return { id };
  });
  ctx.route('POST', '/web-push/unsubscribe', ({ body }) => {
    subscribers.delete(idOf(String(body.endpoint ?? '')));
    return { ok: true };
  });
  ctx.route('DELETE', '/web-push/subscribers/:id', ({ params }) => {
    subscribers.delete(params.id!);
    return { ok: true };
  });
  ctx.route('POST', '/web-push/test', async () => {
    const all = subscribers.all();
    await Promise.all(all.map(s => push(s, { title: 'goalkeeper', body: 'Notifications reach this device.', tag: 'test', url: '/needs-you' })));
    return { sent: all.length };
  });

  const tell = (decision: Decision) => {
    // Filed away by a rule before anyone was told: nothing to tell.
    if (decision.status !== 'open') return;
    if (decision.kind === 'read' && !reports) return;
    // Delivery must not hold up or fail the work that raised the decision.
    for (const subscriber of subscribers.all()) void push(subscriber, payload(decision));
  };
  ctx.after(DecisionHook, tell);
  // Back from a snooze: tell them again, as if it had just arrived.
  ctx.after(WakeHook, tell);
};
export default setup;
