import type { ServerSetup } from '@goalkeeper/sdk/server';
import { DecisionHook } from '../needs-you/api.ts';
import { WorkflowActionHook, WorkflowActionsHook } from '../workflows/api.ts';

/** Slack reads <, > and & as markup, so a title cannot be allowed to write links or mentions. */
export const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const setup: ServerSetup = ctx => {
  const webhook = ctx.env('SLACK_WEBHOOK_URL')!;
  const link = ctx.env('GOALKEEPER_PUBLIC_URL');
  ctx.after(DecisionHook, decision => {
    const text = `Needs you: ${escape(decision.title)}${link ? `\n<${link.replace(/\/$/, '')}/needs-you|Open>` : ''}`;
    // A Slack outage must not hold up or fail the work that raised the decision.
    fetch(webhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(10_000) })
      .then(r => r.ok || console.error(`Slack answered ${r.status}`))
      .catch(error => console.error('Slack:', error.message));
  });

  // A workflow step can post too. Unlike a notice, a failure here fails the step: the workflow asked.
  ctx.before(WorkflowActionsHook, list => [
    ...list,
    { id: 'slack.post', label: 'Post to Slack', description: 'Posts a message to your Slack channel.', fields: [{ name: 'text', description: 'What to post', required: true }] },
  ]);
  ctx.before(WorkflowActionHook, async call => {
    if (call.action !== 'slack.post') return;
    const text = (call.with.text ?? '').trim();
    if (!text) throw new Error('slack.post needs text');
    const r = await fetch(webhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: `${escape(call.workflow)}: ${escape(text.slice(0, 3000))}` }), signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error(`Slack answered ${r.status}`);
    return { ...call, result: 'Posted to Slack' };
  });
};
export default setup;
