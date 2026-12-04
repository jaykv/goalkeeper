import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Session } from '@goalkeeper/sdk';
import { HttpError, requireString, type ServerSetup } from '@goalkeeper/sdk/server';
import { SessionsService } from '../sessions/api.ts';
import { StoreService } from '../store/api.ts';
import { BoardPostHook, BoardService, channelName, type Board, type Message } from './api.ts';

const mcp = fileURLToPath(new URL('./mcp.mjs', import.meta.url));
const MAX_TEXT = 4000;
const MAX_AGENT_POSTS = 10;

const setup: ServerSetup = ctx => {
  const messages = ctx.use(StoreService).collection<Message>('board');
  const sessions = ctx.use(SessionsService);
  const all = () => messages.all().sort((a, b) => a.at - b.at);

  const board: Board = {
    messages: all,
    post(proposed) {
      const { channel, re, author, text, sessionId, projectId } = ctx.hooks.filterSync(BoardPostHook, proposed);
      const parent = re ? messages.get(re) : undefined;
      if (re && !parent) throw new HttpError(404, 'No such message');
      const name = parent?.channel ?? (channelName(channel ?? '') || 'general');
      const body = text.trim().slice(0, MAX_TEXT);
      if (!body) throw new HttpError(400, 'Say something');
      const message = messages.put({ id: randomUUID().slice(0, 8), channel: name, projectId: parent ? parent.projectId : (projectId ?? (sessionId ? sessions.get(sessionId).projectId : undefined)), re: parent ? (parent.re ?? parent.id) : undefined, author, sessionId, text: body, at: Date.now() });
      void ctx.hooks.emit(BoardPostHook, message);
      return message;
    },
  };
  ctx.provide(BoardService, board);

  /** Turns under way that were given the tools. */
  const open = new Map<string, { dir: string; posted: number }>();

  /** Takes what the agent has posted since last time. */
  function collect(session: Session) {
    const turn = open.get(session.id);
    if (!turn) return;
    const outbox = join(turn.dir, 'outbox.jsonl');
    if (existsSync(outbox)) {
      renameSync(outbox, `${outbox}.taken`);
      for (const line of readFileSync(`${outbox}.taken`, 'utf8').split('\n').filter(Boolean)) {
        if (turn.posted++ >= MAX_AGENT_POSTS) break;
        try {
          const { text, channel, re } = JSON.parse(line);
          // Who wrote it is decided here, never by the agent.
          board.post({ text, channel, re, sessionId: session.id, author: { name: session.title.slice(0, 60), kind: 'agent' } });
        } catch (error) {
          console.error('Board post from a session:', (error as Error).message);
        }
      }
      rmSync(`${outbox}.taken`, { force: true });
    }
    // An agent reads its own project's posts and the ones meant for everyone.
    const visible = all().filter(m => !m.projectId || m.projectId === session.projectId);
    writeFileSync(join(turn.dir, 'board.json'), JSON.stringify(visible.slice(-200)));
  }

  const timer = setInterval(() => {
    for (const id of open.keys()) collect(sessions.get(id));
  }, 1000);
  ctx.onDispose(() => clearInterval(timer));

  sessions.addTools(session => {
    const dir = join(ctx.dataDir, 'board', session.id);
    mkdirSync(dir, { recursive: true });
    open.set(session.id, { dir, posted: 0 });
    collect(session);
    return {
      board: {
        command: process.execPath,
        args: [mcp, dir],
        async close() {
          collect(sessions.get(session.id));
          open.delete(session.id);
        },
      },
    };
  });
  sessions.addContext(session =>
    session.mode === 'normal' ? 'There is a team board (the `board` tools). Read it before starting; post once when you finish something others should know.' : '',
    'Team board',
  );

  ctx.route('GET', '/board', () => all());
  // Whoever holds the token is the person; agents never do.
  ctx.route('POST', '/board/messages', ({ body }) =>
    board.post({ projectId: body.projectId || undefined, channel: String(body.channel ?? ''), re: body.re || undefined, text: requireString(body, 'text'), author: { name: 'you', kind: 'person' } }),
  );
};
export default setup;
