import { randomUUID } from 'node:crypto';
import type { Session } from '@goalkeeper/sdk';
import { HttpError, type ServerSetup } from '@goalkeeper/sdk/server';
import { InboxService, ResolveHook } from '../needs-you/api.ts';
import { BranchHook, SessionsService, ToolCallHook } from '../sessions/api.ts';
import { StoreService } from '../store/api.ts';
import { AskFirstService, asks, described, kindOf, LEVELS, type Answer, type Ask, type Level } from './api.ts';

const GIVE_UP_MS = 15 * 60_000;
const OPTIONS = [
  { id: 'allow', label: 'Allow once', recommended: true },
  { id: 'always', label: 'Allow this kind for the session' },
  { id: 'deny', label: 'Say no' },
];

interface Chosen {
  id: string;
  level: Level;
  /** Kinds a person allowed for the rest of the session. */
  always: string[];
}

/** The call as a person changed it before allowing it; undefined when they left it alone. */
function changed(ask: Ask, input: Record<string, unknown>, edited: unknown): Record<string, unknown> | undefined {
  if (!edited || typeof edited !== 'object' || JSON.stringify(edited) === JSON.stringify(input)) return undefined;
  const command = (edited as Record<string, unknown>).command;
  if (ask.editable === undefined || typeof command !== 'string' || !command.trim()) throw new HttpError(400, 'Only a command can be changed before it runs');
  // Only the command: its other arguments decide how it runs, and are not shown to whoever answers.
  return { ...input, command };
}

const setup: ServerSetup = ctx => {
  const sessions = ctx.use(SessionsService);
  const inbox = ctx.optional(InboxService);
  const chosen = ctx.use(StoreService).collection<Chosen>('ask-first');
  const seconds = Number(process.env.GOALKEEPER_ASK_TO_NEEDS_YOU_SECONDS ?? 60);
  const toNeedsYouMs = (Number.isFinite(seconds) && seconds >= 0 ? seconds : 60) * 1000;
  const waiting = new Map<string, { ask: Ask; input: Record<string, unknown>; answer: (a: Answer, reason?: string, edited?: Record<string, unknown>) => void; card?: string }>();

  const defaultLevel = () => chosen.get('default')?.level ?? 'never';
  // Only sessions a person started ask. A Bot goes by its trust stage; a workflow by its own steps.
  const byPerson = (s: Session) => !s.hidden && !s.botId && !!sessions.events(s.id).find(e => e.type === 'user')?.person;
  const levelOf = (s: Session): Level => chosen.get(s.id)?.level ?? (byPerson(s) ? defaultLevel() : 'never');

  // Late, after the floor (principles, command hooks, read-only): a call they refuse never reaches a person.
  ctx.before(
    ToolCallHook,
    async call => {
      const s = call.session;
      if (s.hidden || s.botId) return call;
      const kind = kindOf(call.tool);
      if (!asks(levelOf(s), kind) || chosen.get(s.id)?.always.includes(kind)) return call;
      const input = call.input && typeof call.input === 'object' ? (call.input as Record<string, unknown>) : {};
      const ask: Ask = {
        id: randomUUID(),
        sessionId: s.id,
        kind,
        what: described(kind, call.input, s.workdir),
        why: typeof input.description === 'string' ? input.description.slice(0, 300) : undefined,
        // ACP agents take only yes or no: a changed call would be refused.
        editable: kind === 'command' && typeof input.command === 'string' && !call.tool.startsWith('acp:') ? input.command : undefined,
        at: Date.now(),
      };
      const [answer, reason, edited] = await new Promise<[Answer, string?, Record<string, unknown>?]>(resolve => {
        const entry: { ask: Ask; input: Record<string, unknown>; answer: (a: Answer, r?: string, e?: Record<string, unknown>) => void; card?: string } = { ask, input, answer: (a, r, e) => resolve([a, r, e]) };
        waiting.set(ask.id, entry);
        const live = sessions.live(s.id).findLast(i => i.kind === 'call' && i.tool === call.tool);
        const over = sessions.pause(s.id, {
          id: ask.id,
          reason: 'tool_call',
          message: `${kind === 'command' ? 'Run' : kind === 'edit' ? 'Change' : 'Use'} ${ask.what}?`,
          callId: live?.id,
          schema: {
            type: 'object',
            properties: {
              approved: { type: 'boolean' },
              always: { type: 'boolean', description: 'Allow this kind for the rest of the session' },
              reason: { type: 'string', description: 'Why not, or what to do instead' },
              ...(ask.editable !== undefined && { editedArgs: { type: 'object', description: 'Full replacement of the tool args. Not merged.' } }),
            },
            required: ['approved'],
          },
          metadata: { 'ag-ui:tool-execution': 'server', kind, what: ask.what, ...(ask.why && { why: ask.why }), args: input },
          answer: payload => {
            if (payload === undefined) return entry.answer('deny');
            if (typeof payload?.approved !== 'boolean') throw new HttpError(400, 'Say approved: true or false');
            entry.answer(payload.approved ? (payload.always ? 'always' : 'allow') : 'deny', payload.reason ? String(payload.reason).slice(0, 500) : undefined, changed(ask, input, payload.editedArgs));
          },
        });
        // Nobody in the session after a minute: it also comes to Needs you, the one place people check.
        const later = setTimeout(() => {
          if (!inbox || !waiting.has(ask.id)) return;
          entry.card = inbox.add({
            kind: 'choose',
            title: `${s.title}: may it ${kind === 'command' ? 'run' : kind === 'edit' ? 'change' : 'use'} ${ask.what.split('\n')[0]!.slice(0, 80)}?`,
            detail: [ask.why, kind === 'command' ? `\`\`\`\n${ask.what}\n\`\`\`` : ask.what, 'The agent is waiting for your answer.'].filter(Boolean).join('\n\n'),
            sessionId: s.id,
            options: OPTIONS,
            evidence: [{ label: 'Asked', value: new Date(ask.at).toISOString() }],
          }).id;
        }, toNeedsYouMs);
        // The turn was stopped, or nobody answered for a long time: the answer is no.
        const watch = setInterval(() => {
          let gone = false;
          try {
            gone = sessions.get(s.id).status !== 'working';
          } catch {
            gone = true;
          }
          if (gone) entry.answer('deny', 'The turn ended');
          else if (Date.now() - ask.at > GIVE_UP_MS) entry.answer('deny', 'Nobody answered in 15 minutes');
        }, 1000);
        const done = entry.answer;
        entry.answer = (a, r, e) => {
          clearTimeout(later);
          clearInterval(watch);
          if (!waiting.delete(ask.id)) return;
          over();
          if (entry.card && inbox?.list().find(d => d.id === entry.card)?.status === 'open') void inbox.resolve(entry.card, 'dismiss').catch(() => {});
          done(a, r, e);
        };
      });
      if (answer === 'deny') throw new Error(reason ? `The person said no: ${reason}` : 'The person said no');
      if (answer === 'always') {
        const mine = chosen.get(s.id) ?? { id: s.id, level: levelOf(s), always: [] };
        chosen.put({ ...mine, always: [...new Set([...mine.always, kind])] });
      }
      return edited ? { ...call, input: edited } : call;
    },
    { priority: 900 },
  );

  // An answer from the Needs you card.
  ctx.after(ResolveHook, decision => {
    const entry = [...waiting.values()].find(w => w.card === decision.id);
    if (!entry || !decision.resolution || decision.resolution === 'dismiss') return;
    const answer = (['allow', 'always', 'deny'] as const).find(a => a === decision.resolution);
    entry.answer(answer ?? 'deny', answer ? undefined : decision.resolution);
  });

  // Kinds allowed there were allowed there.
  ctx.after(BranchHook, ({ from, to }) => void (chosen.get(from.id) && !chosen.get(to.id) && chosen.put({ id: to.id, level: chosen.get(from.id)!.level, always: [] })));
  ctx.provide(AskFirstService, { choose: (sessionId, level) => void chosen.put({ id: sessionId, level, always: [] }) });

  ctx.route('GET', '/ask-first', () => ({ levels: LEVELS, default: defaultLevel(), waiting: [...waiting.values()].map(w => w.ask) }));
  ctx.route('POST', '/ask-first', ({ body }) => {
    const level = LEVELS.find(l => l.id === body.level)?.id;
    if (!level) throw new HttpError(400, 'Choose never, commands or changes');
    chosen.put({ id: 'default', level, always: [] });
    return { default: level };
  });
  ctx.route('GET', '/ask-first/sessions/:id', ({ params }) => {
    const s = sessions.get(params.id!);
    return { level: levelOf(s), default: defaultLevel(), always: chosen.get(s.id)?.always ?? [], asks: !s.hidden && !s.botId, waiting: [...waiting.values()].filter(w => w.ask.sessionId === s.id).map(w => w.ask) };
  });
  ctx.route('POST', '/ask-first/sessions/:id', ({ params, body }) => {
    const s = sessions.get(params.id!);
    if (s.botId) throw new HttpError(409, 'A Bot’s session goes by its trust stage, on its page');
    const level = LEVELS.find(l => l.id === body.level)?.id;
    if (!level) throw new HttpError(400, 'Choose never, commands or changes');
    chosen.put({ id: s.id, level, always: [] });
    return { level };
  });
  ctx.route('POST', '/ask-first/asks/:id', ({ params, body }) => {
    const entry = waiting.get(params.id!);
    if (!entry) throw new HttpError(404, 'That ask was already answered or has ended');
    const answer = (['allow', 'always', 'deny'] as const).find(a => a === body.answer);
    if (!answer) throw new HttpError(400, 'Answer allow, always or deny');
    const edit = typeof body.command === 'string' && answer !== 'deny' && body.command !== entry.ask.editable ? { command: body.command } : undefined;
    entry.answer(answer, typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim().slice(0, 500) : undefined, edit && changed(entry.ask, entry.input, edit));
    return { ok: true };
  });
};
export default setup;
