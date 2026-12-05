/** What needs you, on your phone: one ntfy message per decision. https://docs.ntfy.sh/publish/ */
import type { Decision } from '@goalkeeper/sdk';
import type { ServerSetup } from '@goalkeeper/sdk/server';
import { DecisionHook, WakeHook } from '../needs-you/api.ts';
import { WorkflowActionHook, WorkflowActionsHook } from '../workflows/api.ts';

/** The JSON ntfy takes; https://docs.ntfy.sh/publish/#publish-as-json */
export function message(decision: Decision, topic: string, link?: string) {
  const blocking = decision.kind !== 'read';
  return {
    topic,
    title: `Needs you: ${decision.title}`.slice(0, 250),
    // The detail can hold code and long text; a glance is enough to decide whether to look now.
    message: decision.detail.replace(/\s+/g, ' ').trim().slice(0, 400) || decision.title,
    priority: blocking ? 4 : 2,
    tags: [blocking ? 'raising_hand' : 'memo'],
    ...(link ? { click: `${link.replace(/\/$/, '')}/needs-you` } : {}),
  };
}

const setup: ServerSetup = ctx => {
  const topic = ctx.env('NTFY_TOPIC')!;
  const server = (ctx.env('NTFY_SERVER') || 'https://ntfy.sh').replace(/\/$/, '');
  const token = ctx.env('NTFY_TOKEN');
  const reports = ctx.env('NTFY_REPORTS') === 'true';
  const link = ctx.env('GOALKEEPER_PUBLIC_URL');
  const tell = (decision: Decision) => {
    // Filed away by a rule before anyone was told: nothing to tell.
    if (decision.status !== 'open') return;
    if (decision.kind === 'read' && !reports) return;
    // An ntfy outage must not hold up or fail the work that raised the decision.
    fetch(server, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(message(decision, topic, link)),
      signal: AbortSignal.timeout(10_000),
    })
      .then(r => r.ok || console.error(`ntfy answered ${r.status}`))
      .catch(error => console.error('ntfy:', error.message));
  };
  ctx.after(DecisionHook, tell);
  // Back from a snooze: tell them again, as if it had just arrived.
  ctx.after(WakeHook, tell);

  ctx.before(WorkflowActionsHook, list => [
    ...list,
    {
      id: 'ntfy.push',
      label: 'Push to your phone',
      description: 'Sends a notification through ntfy.',
      fields: [
        { name: 'message', description: 'What it says', required: true },
        { name: 'title', description: 'A title' },
        { name: 'priority', description: '1 (min) to 5 (urgent), default 3' },
      ],
    },
  ]);
  ctx.before(WorkflowActionHook, async call => {
    if (call.action !== 'ntfy.push') return;
    const text = (call.with.message ?? '').trim();
    if (!text) throw new Error('ntfy.push needs a message');
    const priority = Math.min(5, Math.max(1, Math.trunc(Number(call.with.priority) || 3)));
    const r = await fetch(server, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ topic, title: (call.with.title || call.workflow).slice(0, 250), message: text.slice(0, 4000), priority, ...(link ? { click: link } : {}) }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) throw new Error(`ntfy answered ${r.status}`);
    return { ...call, result: 'Pushed' };
  });
};
export default setup;
