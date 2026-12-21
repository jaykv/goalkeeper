import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { Session } from '@goalkeeper/sdk';
import { HttpError, type ServerSetup } from '@goalkeeper/sdk/server';
import { InboxService, ResolveHook } from '../needs-you/api.ts';
import { fileToolServer, SessionsService, type ToolServer } from '../sessions/api.ts';
import { fitting, QuestionsService, schemaOf, type Answers, type Field, type Question } from './api.ts';

const GIVE_UP_MS = 25 * 60_000;
const TO_NEEDS_YOU_MS = 60_000;
/** People enter those in Settings, where agents cannot read them. */
const SECRET = /\b(password|passphrase|api[ -]?key|secret|token|private key)\b/i;

const TOOLS = [
  {
    name: 'ask_question',
    description:
      'Stop and ask the person something you cannot find out yourself and that changes what you do next, then wait for the answer. Prefer choices, best first. Do not ask for permission or for what the code can tell you.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'What you need to know, in one line' },
        fields: {
          type: 'array',
          items: {
            type: 'object',
            properties: { id: { type: 'string' }, label: { type: 'string' }, kind: { type: 'string', enum: ['choice', 'choices', 'text', 'number', 'yes-no'] }, options: { type: 'array', items: { type: 'string' } } },
            required: ['label', 'kind'],
          },
        },
      },
      required: ['title', 'fields'],
    },
  },
];

function formOf(args: any): { title: string; fields: Field[] } {
  const title = String(args.title ?? '').trim().slice(0, 300);
  const fields = (Array.isArray(args.fields) ? args.fields : []).slice(0, 8).map((f: any, i: number): Field => {
    const kind = (['choice', 'choices', 'text', 'number', 'yes-no'] as const).find(k => k === f?.kind) ?? 'text';
    const options = kind === 'choice' || kind === 'choices' ? (Array.isArray(f?.options) ? f.options : []).slice(0, 8).map((o: unknown) => String(o).slice(0, 200)) : undefined;
    if (options && !options.length) throw new Error(`"${f?.label}": a choice needs options`);
    return { id: String(f?.id || `q${i + 1}`).slice(0, 40), label: String(f?.label ?? '').slice(0, 300), kind, options };
  });
  if (!title || !fields.length || fields.some((f: Field) => !f.label)) throw new Error('Give a title and 1 to 8 fields, each with a label');
  if (new Set(fields.map((f: Field) => f.id)).size < fields.length) throw new Error('Two fields share an id');
  if ([title, ...fields.map((f: Field) => f.label)].some(t => SECRET.test(t))) throw new Error('Never ask for a password, token or key here: the person enters those in Settings');
  return { title, fields };
}

const said = (fields: Field[], answers: Answers) =>
  fields.map(f => `${f.label}: ${Array.isArray(answers[f.id]) ? (answers[f.id] as string[]).join(', ') || 'none' : answers[f.id] === true ? 'yes' : answers[f.id] === false ? 'no' : answers[f.id]}`).join('\n');

const setup: ServerSetup = ctx => {
  const sessions = ctx.use(SessionsService);
  const inbox = ctx.optional(InboxService);
  const open = new Map<string, { question: Question; settle: (answers: Answers | undefined) => void; card?: string }>();

  async function ask(session: Session, title: string, fields: Field[], callId?: string): Promise<Answers | undefined> {
    const question: Question = { id: randomUUID(), sessionId: session.id, title, fields, at: Date.now() };
    return new Promise<Answers | undefined>(resolve => {
      const over = sessions.pause(session.id, {
        id: question.id,
        reason: 'input_required',
        message: title,
        callId: callId,
        schema: schemaOf(fields),
        metadata: { fields },
        answer: payload => settle(payload === undefined ? undefined : fitting(fields, payload)),
      });
      const later = setTimeout(() => {
        const entry = open.get(question.id);
        const only = fields.length === 1 ? fields[0]! : undefined;
        // One question with choices can be answered from the card; a longer form is one press away.
        if (entry && inbox)
          entry.card = inbox.add({
            kind: 'choose',
            title: `${session.title}: ${title}`.slice(0, 200),
            detail: `${only ? only.label : fields.map(f => `- ${f.label}`).join('\n')}\n\nThe agent is waiting. ${only?.kind === 'choice' ? 'Pick one, or answer in your own words.' : 'Open the session to answer.'}`,
            sessionId: session.id,
            options: only?.kind === 'choice' ? only.options!.map((label, i) => ({ id: `option-${i}`, label, recommended: i === 0 })) : undefined,
          }).id;
      }, TO_NEEDS_YOU_MS);
      const watch = setInterval(() => {
        let working = false;
        try {
          working = sessions.get(session.id).status === 'working';
        } catch {}
        if (!working || Date.now() - question.at > GIVE_UP_MS) settle(undefined);
      }, 1000);
      const settle = (value: Answers | undefined) => {
        const entry = open.get(question.id);
        if (!open.delete(question.id)) return;
        clearTimeout(later);
        clearInterval(watch);
        over();
        if (entry?.card && inbox?.list().find(d => d.id === entry.card)?.status === 'open') void inbox.resolve(entry.card, 'dismiss').catch(() => {});
        resolve(value);
      };
      open.set(question.id, { question, settle });
    });
  }
  async function answer(session: Session, args: unknown): Promise<string> {
    const { title, fields } = formOf(args);
    const answers = await ask(session, title, fields, sessions.live(session.id).findLast(i => i.kind === 'call' && i.tool.includes('ask_question'))?.id);
    return answers ? `The person answered.\n${said(fields, answers)}` : 'The person did not answer. Use your best judgment, choose what is easy to undo, and say what you assumed.';
  }

  // Only where a person is there to answer: a Bot asks through its decisions, a workflow through its steps.
  const attended = (s: Session) => !s.hidden && !s.botId && !!sessions.events(s.id).find(e => e.type === 'user')?.person;
  ctx.provide(QuestionsService, {
    ask: async (sessionId, title, fields, callId) => {
      const session = sessions.get(sessionId);
      return attended(session) && fields.length ? ask(session, title.slice(0, 300), fields, callId) : undefined;
    },
  });
  sessions.addTools((session): Record<string, ToolServer> =>
    attended(session) ? { questions: { harmless: true, ...fileToolServer(join(ctx.dataDir, 'questions', session.id), { tools: TOOLS, call: (_, args) => answer(session, args), maxCalls: 20, waitMs: GIVE_UP_MS + 30_000 }) } } : {},
  );

  ctx.after(ResolveHook, decision => {
    const entry = [...open.values()].find(o => o.card === decision.id);
    if (!entry || !decision.resolution) return;
    const [only] = entry.question.fields;
    if (decision.resolution === 'dismiss' || entry.question.fields.length > 1 || only!.kind !== 'choice') return entry.settle(undefined);
    entry.settle({ [only!.id]: decision.options?.find(o => o.id === decision.resolution)?.label ?? decision.resolution });
  });

  ctx.route('GET', '/questions/sessions/:id', ({ params }) => [...open.values()].map(o => o.question).filter(q => q.sessionId === params.id));
  ctx.route('POST', '/questions/:id', ({ params, body }) => {
    const entry = open.get(params.id!);
    if (!entry) throw new HttpError(404, 'That question was already answered or has ended');
    if (body.skip) return void entry.settle(undefined);
    let answers: Answers;
    try {
      answers = fitting(entry.question.fields, body.answers);
    } catch (error) {
      throw new HttpError(400, (error as Error).message);
    }
    entry.settle(answers);
  });
};
export default setup;
