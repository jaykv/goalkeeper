import type { ServerSetup } from '@goalkeeper/sdk/server';
import { InboxService } from '../needs-you/api.ts';

/** Slack reads <, > and & as markup, so a title cannot be allowed to write links or mentions. */
export const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const setup: ServerSetup = ctx => {
  const webhook = ctx.env('SLACK_WEBHOOK_URL')!;
  const link = ctx.env('GOALKEEPER_PUBLIC_URL');
  ctx.use(InboxService).onAdd(decision => {
    const text = `Needs you: ${escape(decision.title)}${link ? `\n<${link.replace(/\/$/, '')}/needs-you|Open>` : ''}`;
    // A Slack outage must not hold up or fail the work that raised the decision.
    fetch(webhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(10_000) })
      .then(r => r.ok || console.error(`Slack answered ${r.status}`))
      .catch(error => console.error('Slack:', error.message));
  });
};
export default setup;
