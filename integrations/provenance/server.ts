import { join } from 'node:path';
import type { Session } from '@goalkeeper/sdk';
import { ApiHook, IntegrationHook } from '@goalkeeper/sdk/events';
import type { Hook } from '@goalkeeper/sdk/hooks';
import type { ServerSetup } from '@goalkeeper/sdk/server';
import { BoardPostHook } from '../board/api.ts';
import { MemoryHook } from '../dreams/api.ts';
import { DecisionHook, ResolveHook } from '../needs-you/api.ts';
import { MergeHook, ReposService } from '../repos/api.ts';
import { SecretsService, SecretUseHook } from '../secrets/api.ts';
import { CompactionHook, ModelAttemptHook, SessionHook, SessionsService, ToolCallHook, ToolDeniedHook, TurnEventHook, TurnHook } from '../sessions/api.ts';
import { WriteHook } from '../store/api.ts';
import { openChain, sha, type Entry } from './chain.ts';

const MAX_FIELD = 8000;
/** What agents are told and bound by: its history matters as much as theirs. */
const CONFIG = ['principles', 'knowledge', 'bots', 'projects', 'automations', 'plugins', 'artifacts', 'themes', 'theme-active', 'workflows'];

const setup: ServerSetup = ctx => {
  const sessions = ctx.use(SessionsService);
  const repos = ctx.use(ReposService);
  const secrets = ctx.optional(SecretsService);
  const chain = openChain(join(ctx.dataDir, 'data', 'audit'), ctx.vault);
  const toldBefore = new Set(chain.read().flatMap(e => (e.data.instructions ? [e.data.instructionsHash as string] : [])));

  /** Long text is cut, keeping the hash of the whole; secret values never go in. */
  function clean(value: unknown): unknown {
    if (typeof value === 'string') {
      const masked = (secrets?.values() ?? []).filter(s => s.value.length >= 8).reduce((out, s) => out.split(s.value).join(`[${s.name}]`), value);
      return masked.length > MAX_FIELD ? `${masked.slice(0, MAX_FIELD)}… (${masked.length} characters, sha256 ${sha(masked)})` : masked;
    }
    if (Array.isArray(value)) return value.map(clean);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clean(v)]));
    return value;
  }
  const record = (type: string, data: Record<string, unknown>, sessionId?: string) => void chain.append(type, clean(data) as Record<string, unknown>, sessionId);

  record('server.started', { integrations: 'provenance is recording' });

  // Last among the "before" handlers, so what is written is what actually happens.
  const last = { priority: 1000 };
  ctx.after(SessionHook, s =>
    record('session.created', { title: s.title, repo: repos.get(s.repoId).name, project: s.projectId, runner: s.runner, model: s.model, mode: s.mode, bot: s.botId, parent: s.parentId, base: s.baseSha }, s.id),
  );
  ctx.before(
    TurnHook,
    ({ session, prompt, instructions, env, allowedHosts }) => {
      const message = sessions.events(session.id).findLast(e => e.type === 'user');
      const instructionsHash = sha(instructions);
      record(
        'turn.started',
        {
          by: message?.type === 'user' && message.person ? 'a person' : 'goalkeeper or another agent',
          prompt,
          instructionsHash,
          // The same briefing goes to many turns; it is written out once.
          instructions: toldBefore.has(instructionsHash) ? undefined : instructions,
          env: Object.keys(env),
          allowedHosts,
        },
        session.id,
      );
      toldBefore.add(instructionsHash);
    },
    last,
  );
  ctx.before(ToolCallHook, ({ session, tool, input }) => record('tool.allowed', { tool, input }, session.id), last);
  ctx.after(ToolCallHook, ({ session, tool, output }) => {
    const text = typeof output === 'string' ? output : (JSON.stringify(output) ?? '');
    record('tool.result', { tool, bytes: text.length, sha256: sha(text) }, session.id);
  });
  ctx.after(ToolDeniedHook, ({ session, tool, input, reason }) => record('tool.denied', { tool, input, reason }, session.id));
  // Runners that do not ask before each call still report what they did.
  ctx.before(
    TurnEventHook,
    ({ session, event }) => {
      if (event.type === 'step') record('step', { verb: event.verb, target: event.target }, session.id);
    },
    last,
  );
  ctx.after(CompactionHook, s => record('turn.compacted', {}, s.id));
  // Which model actually did the work, where it was not simply the one asked for.
  ctx.after(ModelAttemptHook, ({ session, attempt, runner, model, ok, error, reason, waitMs, ms }) => {
    if (ok && attempt === 0 && !reason) return;
    record(ok ? 'model.used' : 'model.failed', { runner, model, asked: session.model ?? session.runner, attempt, reason, error, waitMs, ms }, session.id);
  });
  ctx.after(TurnHook, s => {
    record(
      'turn.ended',
      { status: s.status, activity: s.activity, head: repos.head(s.workdir), changed: s.hasChanges ? repos.changed(s.workdir, s.baseSha).slice(0, 200) : [], usage: s.usage },
      s.id,
    );
  });
  ctx.after(DecisionHook, d => record('decision.raised', { id: d.id, kind: d.kind, title: d.title, detail: d.detail, evidence: d.evidence, action: d.action?.type }, d.sessionId));
  ctx.before(ResolveHook, ({ decision, resolution }) => record('decision.answered', { id: decision.id, title: decision.title, resolution, by: 'a person' }, decision.sessionId), last);
  ctx.after(MergeHook, ({ repoId, workdir, branch }) => {
    const session = sessions.list().find(s => s.workdir === workdir);
    record('repo.merged', { repo: repos.get(repoId).name, branch, commit: repos.head(workdir) }, session?.id);
  });
  ctx.after(SecretUseHook, ({ session, names, method, url, status }) => record('secret.used', { names, method, url, status }, session.id));
  ctx.after(MemoryHook, memory => record('memory.written', { id: memory.id, text: memory.text, source: memory.source, status: memory.status }));
  ctx.after(BoardPostHook, m => record('board.posted', { channel: m.channel, author: m.author, text: m.text }, m.sessionId));
  ctx.after(WriteHook, ({ collection, id, value }) => {
    if (CONFIG.includes(collection)) record(value ? 'config.changed' : 'config.removed', { collection, id, value });
  });
  // Everything a person does arrives here. The body is only hashed: it can hold secrets.
  ctx.before(
    ApiHook,
    ({ method, path, body }) => {
      if (method !== 'GET') record('request', { method, path, bodySha256: body === undefined ? undefined : sha(JSON.stringify(body)) });
    },
    last,
  );
  ctx.before(IntegrationHook, change => record('integration.changed', { ...change }), last);
  // Named rather than imported, so provenance works with workflows switched off. Step changes
  // only: the sessions they start are recorded on their own.
  ctx.after({ name: 'workflow.run' } as Hook<never, { run: { id: string; workflowId: string; workflow: { name: string }; cause: string; sessionId?: string; error?: string }; step?: string; status: string }>, ({ run, step, status }) => {
    if (status === 'running' && step) return;
    record('workflow.run', { run: run.id, workflow: run.workflow.name, workflowId: run.workflowId, cause: run.cause, step, status, error: run.error }, run.sessionId);
  });

  /** A session with the one that started it and everything it started. */
  function lineage(id: string): Set<string> {
    const all = sessions.list();
    const ids = new Set([id]);
    let parent = all.find(s => s.id === id)?.parentId;
    while (parent && !ids.has(parent)) {
      ids.add(parent);
      parent = all.find(s => s.id === parent)?.parentId;
    }
    const children = (of: string): Session[] => all.filter(s => s.parentId === of);
    for (const queue = [id]; queue.length; ) {
      for (const child of children(queue.pop()!)) {
        if (ids.has(child.id)) continue;
        ids.add(child.id);
        queue.push(child.id);
      }
    }
    return ids;
  }

  ctx.route('GET', '/provenance', ({ query }): Entry[] => {
    const entries = chain.read();
    if (!query.session) return entries.slice(-Math.min(Number(query.limit) || 200, 1000));
    const ids = lineage(query.session);
    return entries.filter(e => e.sessionId && ids.has(e.sessionId));
  });
  ctx.route('GET', '/provenance/verify', () => chain.verify());
  ctx.route('GET', '/provenance/export', () => ({ head: chain.head(), entries: chain.read() }));
};
export default setup;
