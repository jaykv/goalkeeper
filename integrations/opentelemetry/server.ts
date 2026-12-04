/** OTLP/HTTP with JSON, written by hand: one span a turn needs no SDK. */
import { createHash, randomBytes } from 'node:crypto';
import type { Session } from '@goalkeeper/sdk';
import type { ServerSetup } from '@goalkeeper/sdk/server';
import { DecisionHook, ResolveHook } from '../needs-you/api.ts';
import { CompactionHook, SessionsService, TurnEventHook, TurnHook } from '../sessions/api.ts';

type Attributes = Record<string, string | number | boolean | undefined>;

export const attributes = (values: Attributes) =>
  Object.entries(values)
    .filter(([, v]) => v !== undefined)
    .map(([key, v]) => ({
      key,
      value: typeof v === 'string' ? { stringValue: v } : typeof v === 'boolean' ? { boolValue: v } : Number.isInteger(v) ? { intValue: String(v) } : { doubleValue: v },
    }));

const nanos = (ms: number) => `${BigInt(Math.round(ms)) * 1_000_000n}`;

interface Open {
  start: number;
  events: { timeUnixNano: string; name: string; attributes: object[] }[];
}

const setup: ServerSetup = ctx => {
  const sessions = ctx.use(SessionsService);
  const endpoint = `${ctx.env('OTEL_EXPORTER_OTLP_ENDPOINT')!.replace(/\/$/, '')}/v1/traces`;
  new URL(endpoint);
  const headers = Object.fromEntries(
    (ctx.env('OTEL_EXPORTER_OTLP_HEADERS') ?? '')
      .split(',')
      .filter(pair => pair.includes('='))
      .map(pair => [pair.slice(0, pair.indexOf('=')).trim(), pair.slice(pair.indexOf('=') + 1).trim()]),
  );
  const service = ctx.env('OTEL_SERVICE_NAME') ?? 'goalkeeper';
  const content = ctx.env('OTEL_INCLUDE_CONTENT') === 'true';
  const turns = new Map<string, Open>();
  const sending = new Set<Promise<unknown>>();

  /** A session and everything it delegated share a trace. */
  const traceId = (session: Session) => {
    let root = session;
    for (let i = 0; root.parentId && i < 10; i++) root = sessions.get(root.parentId);
    return createHash('sha256').update(root.id).digest('hex').slice(0, 32);
  };

  function send(span: object) {
    const body = { resourceSpans: [{ resource: { attributes: attributes({ 'service.name': service }) }, scopeSpans: [{ scope: { name: 'goalkeeper' }, spans: [span] }] }] };
    // A collector that is down must never slow or fail the work being traced.
    const request = fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) })
      .then(r => r.ok || console.error(`OpenTelemetry collector answered ${r.status}`))
      .catch(error => console.error('OpenTelemetry:', error.message))
      .finally(() => sending.delete(request));
    sending.add(request);
  }

  const note = (sessionId: string | undefined, name: string, values: Attributes) => {
    turns.get(sessionId ?? '')?.events.push({ timeUnixNano: nanos(Date.now()), name, attributes: attributes(values) });
  };

  const span = (session: Session, name: string, start: number, values: Attributes, events: Open['events'] = [], failed?: string) =>
    send({
      traceId: traceId(session),
      spanId: randomBytes(8).toString('hex'),
      name,
      kind: 1,
      startTimeUnixNano: nanos(start),
      endTimeUnixNano: nanos(Date.now()),
      attributes: attributes({ 'session.id': session.id, 'gen_ai.agent.name': session.runner, 'gen_ai.request.model': session.model, 'goalkeeper.mode': session.mode, 'goalkeeper.title': content ? session.title : undefined, ...values }),
      events,
      status: failed === undefined ? { code: 1 } : { code: 2, message: content ? failed : 'failed' },
    });

  ctx.before(TurnHook, ({ session }) => void turns.set(session.id, { start: Date.now(), events: [] }), { priority: 200 });
  // After redaction has run, so nothing it removes is sent.
  ctx.before(
    TurnEventHook,
    ({ session, event }) => {
      if (event.type === 'step') note(session.id, 'tool', { 'gen_ai.tool.name': event.verb, 'goalkeeper.target': content ? event.target.slice(0, 500) : undefined });
    },
    { priority: 200 },
  );
  ctx.after(CompactionHook, session => note(session.id, 'compaction', {}));
  ctx.after(TurnHook, session => {
    const turn = turns.get(session.id);
    turns.delete(session.id);
    if (!turn) return;
    span(
      session,
      'agent.turn',
      turn.start,
      { 'gen_ai.usage.input_tokens': session.usage?.inputTokens, 'gen_ai.usage.output_tokens': session.usage?.outputTokens, 'goalkeeper.cost_usd': session.usage?.costUsd, 'goalkeeper.changed': !!session.hasChanges },
      turn.events,
      session.status === 'failed' ? session.activity : undefined,
    );
  });
  // How long a person took to answer is part of how long the work took.
  ctx.after(DecisionHook, d => note(d.sessionId, 'decision.raised', { 'goalkeeper.decision.kind': d.kind }));
  ctx.after(ResolveHook, d => {
    if (!d.sessionId) return;
    span(sessions.get(d.sessionId), 'decision.wait', d.createdAt, { 'goalkeeper.decision.kind': d.kind, 'goalkeeper.decision.approved': d.resolution === 'approve' });
  });
  ctx.onDispose(async () => void (await Promise.allSettled([...sending])));
};
export default setup;
