import { exec, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defineHook } from '../packages/sdk/src/hooks.ts';
import { createParser } from '../integrations/runner-claude-code/parse.ts';
import { serveToolHooks } from '../integrations/runner-claude-code/tool-hooks.ts';
import { HookRegistry } from '../packages/server/src/hooks.ts';
import { gitRepo, product, tmp, until } from './helpers.ts';

const Word = defineHook<string>('word');

describe('hooks', () => {
  it('lets each handler change the payload in order of priority, and any one block it', async () => {
    const hooks = new HookRegistry();
    hooks.before('late', Word, w => `${w} late`, { priority: 10 });
    hooks.before('first', Word, w => `${w} first`);
    hooks.before('quiet', Word, () => {});
    expect(await hooks.filter(Word, 'go')).toBe('go first late');
    expect(hooks.filterSync(Word, 'go')).toBe('go first late');
    hooks.before('guard', Word, () => {
      throw new Error('not that word');
    });
    await expect(hooks.filter(Word, 'go')).rejects.toThrow('not that word');
    expect(() => hooks.filterSync(Word, 'go')).toThrow('not that word');
  });

  it('blocks when a handler never answers', async () => {
    const hooks = new HookRegistry(20);
    hooks.before('stuck', Word, () => new Promise<void>(() => {}));
    await expect(hooks.filter(Word, 'go')).rejects.toThrow('took too long');
    expect(hooks.incidentsOf('stuck')).toMatchObject([{ kind: 'blocked' }]);
    // One that is slow by nature says so.
    const patient = new HookRegistry(5);
    patient.before('slow', Word, w => new Promise<string>(r => setTimeout(() => r(`${w}!`), 30)), { limitMs: 500 });
    expect(await patient.filter(Word, 'go')).toBe('go!');
  });

  it('refuses an async handler where nobody can wait, and keeps going past a failing after', async () => {
    const hooks = new HookRegistry();
    hooks.before('slow', Word, async w => w);
    expect(() => hooks.filterSync(Word, 'go')).toThrow('must not be async');
    const told: string[] = [];
    hooks.after('broken', Word, () => {
      throw new Error('oops');
    });
    hooks.after('fine', Word, w => void told.push(w));
    expect(await hooks.emit(Word, 'go')).toEqual(['broken, after word: oops']);
    expect(told).toEqual(['go']);
    expect(hooks.of('fine')).toEqual(['after word']);
  });
});

/** A mod written the way a user would write one: a folder, and no change to anything else. */
function mod(): string {
  const root = tmp();
  const dir = join(root, 'house-rules');
  mkdirSync(dir);
  writeFileSync(join(dir, 'integration.json'), JSON.stringify({ id: 'house-rules', name: 'House rules', description: 'A test mod' }));
  writeFileSync(
    join(dir, 'server.ts'),
    `export default ctx => {
  const seen = [];
  ctx.route('GET', '/seen', () => seen);
  ctx.before({ name: 'turn' }, turn => ({ ...turn, instructions: turn.instructions + '\\nWrite in British English.' }));
  ctx.before({ name: 'board.post' }, post => ({ ...post, text: post.text.toUpperCase() }));
  ctx.before({ name: 'turn.event' }, ({ event }) => { if (event.text?.includes('forbidden')) throw new Error('house rules'); });
  ctx.before({ name: 'repo.merge' }, () => { throw new Error('No merging on Fridays'); });
  ctx.before({ name: 'decision.resolve' }, ({ decision }) => { if (decision.title === 'held') throw new Error('Not yet'); });
  ctx.after({ name: 'store.write' }, write => void seen.push(write.collection));
  ctx.after({ name: 'api.request' }, request => void seen.push(request.method + ' ' + request.path));
};
`,
  );
  return root;
}

describe('a mod', () => {
  it('changes, blocks and watches the app from its own folder', async () => {
    let instructions = '';
    const p = await product(
      turn => {
        instructions = turn.instructions;
        writeFileSync(join(turn.session.workdir, 'made.txt'), 'x');
        turn.emit({ type: 'text', text: 'something forbidden' });
        turn.emit({ type: 'text', text: 'done' });
      },
      { roots: [mod()] },
    );
    const repo = gitRepo();
    const { id: repoId } = await p.call('POST', '/repos', { path: repo });
    const { id } = await p.call('POST', '/sessions', { prompt: 'make a file', repoId, runner: 'scripted' });
    const session = await until(async () => {
      const found = await p.call('GET', `/sessions/${id}`);
      return found.status !== 'working' && found;
    });
    expect(instructions).toContain('British English');
    expect(session.events.filter((e: any) => e.type !== 'turn').map((e: any) => e.text ?? `${e.verb} ${e.target}`)).toEqual(['make a file', 'Withheld house rules', 'done']);

    expect((await p.call('POST', '/board/messages', { channel: 'general', text: 'quiet' })).text).toBe('QUIET');

    const before = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
    await expect(p.call('POST', `/sessions/${id}/merge`)).rejects.toThrow('No merging on Fridays');
    expect(execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' })).toBe(before);

    const seen = await p.call<string[]>('GET', '/seen');
    expect(seen).toContain('sessions');
    expect(seen).toContain('POST /board/messages');

    const listed = p.kernel.list().find(i => i.id === 'house-rules')!;
    expect(listed.hooks).toContain('before repo.merge');
    expect(listed.incidents.map(i => i.hook)).toContain('repo.merge');
    await p.kernel.stop();
  });

  it('can be made entirely of hooks: secrets stay out of what is kept', async () => {
    const value = 'sk-test-0123456789';
    const p = await product(({ emit }) => {
      emit({ type: 'step', verb: 'Ran', target: 'env', output: `API_KEY=${value}` });
      emit({ type: 'text', text: `The key is ${value}.` });
    });
    await p.call('POST', '/secrets', { name: 'API_KEY', value, expose: true });
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    const { id } = await p.call('POST', '/sessions', { prompt: 'show me', repoId, runner: 'scripted' });
    const session = await until(async () => {
      const found = await p.call('GET', `/sessions/${id}`);
      return found.status !== 'working' && found;
    });
    expect(JSON.stringify(session)).not.toContain(value);
    expect(session.events.findLast((e: any) => e.type === 'text').text).toBe('The key is [API_KEY].');
    const post = await p.call('POST', '/board/messages', { channel: 'general', text: `try ${value}` });
    expect(post.text).toBe('try [API_KEY]');
    await p.kernel.stop();
  });
});

describe('a refused tool call', () => {
  it('is not shown as having run', () => {
    const events: any[] = [];
    const parser = createParser('/w', e => e.type === 'step' && events.push(e));
    parser.line(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'rm x' } }] } }));
    parser.line(JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't', is_error: true, content: 'PreToolUse:Bash hook error: no' }] } }));
    expect(events).toMatchObject([{ verb: 'Refused', target: 'rm x' }]);
  });
});

describe('tool-call hooks', () => {
  const mods = {
    before: async (call: any) => (call.input.command.startsWith('rm') ? { deny: 'No deleting' } : { input: { command: `${call.input.command} --quiet` } }),
    after: async () => ({ feedback: 'The linter found 2 problems' }),
  };
  /** Runs the script Claude Code would run, with the server side answering. */
  const ask = (command: string, event: object) =>
    new Promise<{ code: number; out: string; err: string }>(done => {
      const child = exec(command, (error, out, err) => done({ code: (error?.code as number) ?? 0, out, err }));
      child.stdin!.end(JSON.stringify(event));
    });

  it('answers Claude Code in its own terms, and blocks when it cannot answer', async () => {
    const dir = join(tmp(), 'exchange');
    const served = serveToolHooks(dir, mods);
    const { command } = served.settings.PreToolUse[0]!.hooks[0]!;
    const pre = (cmd: string) => ask(command, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: cmd } });
    expect(JSON.parse((await pre('rm -rf /')).out).hookSpecificOutput).toMatchObject({ permissionDecision: 'deny', permissionDecisionReason: 'No deleting' });
    expect(JSON.parse((await pre('ls')).out).hookSpecificOutput.updatedInput).toEqual({ command: 'ls --quiet' });
    const post = await ask(command, { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'ls' }, tool_response: {} });
    expect(JSON.parse(post.out).hookSpecificOutput.additionalContext).toBe('The linter found 2 problems');

    served.close();
    // Nobody is listening any more: exit 2 is Claude Code's "do not run this".
    const orphaned = await ask(command, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } });
    expect(orphaned.code).toBe(2);
  });
});
