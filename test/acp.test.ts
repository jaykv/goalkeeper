import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bwrapPath, discoverModels, parseAgents, runAcp, wrapped } from '../integrations/runner-acp/api.ts';
import type { RunnerEvent, RunRequest } from '../integrations/sessions/api.ts';

const fixture = resolve(import.meta.dirname, 'fixtures/acp-agent.mjs');

function request(over: Partial<RunRequest> = {}) {
  const workdir = realpathSync(mkdtempSync(join(tmpdir(), 'gk-acp-')));
  const events: RunnerEvent[] = [];
  const asked: string[] = [];
  const run: RunRequest = {
    session: { workdir } as any,
    prompt: 'Add a file',
    files: [], instructions: '',
    history: [],
    readOnly: false,
    network: { allowedHosts: [], localServer: false },
    tools: {},
    env: {},
    signal: new AbortController().signal,
    emit: event => void events.push(event),
    toolHooks: {
      before: async ({ tool, input }) => {
        asked.push(tool);
        return (input as any).command.startsWith('rm') ? { deny: 'no deleting' } : {};
      },
      after: async () => ({}),
    },
    ...over,
  };
  return { run, events, asked, workdir };
}

describe('the ACP runner', () => {
  const agent = { command: process.execPath, args: [fixture] };

  it('runs an agent, relays what it does, and answers its permission requests through the hooks', async () => {
    const { run, events, asked, workdir } = request();
    await runAcp(agent, run, [join(workdir, 'nothing-here')]);
    expect(asked).toEqual(['acp:edit', 'acp:execute']);
    expect(existsSync(join(workdir, 'made-by-acp'))).toBe(true);
    expect(events.filter(e => e.type === 'step').map(e => (e as any).verb)).toEqual(['edit', 'Failed execute']);
    expect(events.findLast(e => e.type === 'text')).toMatchObject({ text: 'I was told: to add a file' });
  }, 30_000);

  it('refuses changes in a read-only turn', async () => {
    const { run, workdir } = request({ readOnly: true });
    await runAcp(agent, run);
    expect(existsSync(join(workdir, 'made-by-acp'))).toBe(false);
  }, 30_000);

  it('fails clearly when the program is not there', async () => {
    const { run } = request();
    await expect(runAcp({ command: 'no-such-agent-binary', args: [] }, run)).rejects.toThrow(/ENOENT/);
  });

  it('is configured by name and command', () => {
    expect(parseAgents('{"gemini":{"command":"gemini","args":["--experimental-acp"]}}').gemini!.args).toEqual(['--experimental-acp']);
    expect(() => parseAgents('{"Bad Name":{"command":"x"}}')).toThrow();
    expect(wrapped(agent, ['/private/x'], 'linux', null)[0]).toBe(process.execPath);
    const [bwrap, args] = wrapped(agent, ['/private/x'], 'linux', '/usr/bin/bwrap');
    expect(bwrap).toBe('/usr/bin/bwrap');
    expect(args.slice(0, 3)).toEqual(['--dev-bind', '/', '/']);
    expect(args.slice(args.indexOf('--') + 1)).toEqual([agent.command, ...agent.args]);
  });

  it.runIf(process.platform === 'linux' && bwrapPath())('hides our records from the agent with bubblewrap on Linux', () => {
    const secret = realpathSync(mkdtempSync(join(tmpdir(), 'gk-private-')));
    writeFileSync(join(secret, 'key'), 'x');
    const [command, args] = wrapped({ command: 'ls', args: ['-A', secret] }, [secret], 'linux');
    expect(execFileSync(command, args, { encoding: 'utf8' }).trim()).toBe('');
    expect(readdirSync(secret)).toEqual(['key']);
  });

  it('keeps its own conversation where the agent can load it, and runs on the chosen model', async () => {
    const state = mkdtempSync(join(tmpdir(), 'gk-acp-state-'));
    const keeper = { command: process.execPath, args: [resolve(import.meta.dirname, 'fixtures/acp-agent-models.mjs')], env: { ACP_STATE: state } };
    expect(await discoverModels(keeper)).toEqual([{ id: 'small-1', label: 'Small' }, { id: 'big-1', label: 'Big' }]);

    const first = request({ instructions: 'Be brief.', prompt: 'One' });
    const one = await runAcp(keeper, first.run);
    expect(one.resumeId).toMatch(/^s-/);
    expect(one.models?.map(m => m.id)).toEqual(['small-1', 'big-1']);
    expect(first.events.findLast(e => e.type === 'text')).toMatchObject({ text: expect.stringMatching(/^turn 1 on small-1/) });

    // The next turn loads the same session: no instructions or history in the prompt, and nothing replayed into the chat.
    const second = request({ prompt: 'Two', history: [{ type: 'user', text: 'One', at: 0 }, { type: 'text', text: 'long reply '.repeat(50), at: 1 }] });
    second.run.session = { ...second.run.session, resumeId: one.resumeId, model: 'big-1' } as any;
    const two = await runAcp(keeper, second.run);
    expect(two.resumeId).toBe(one.resumeId);
    const said = second.events.filter(e => e.type === 'text').map(e => (e as any).text);
    expect(said).toEqual(['turn 2 on big-1, prompt 3 long']);

    // A session the agent no longer has starts again, with the conversation in the prompt.
    const third = request({ prompt: 'Three', history: [{ type: 'user', text: 'One', at: 0 }] });
    third.run.session = { ...third.run.session, resumeId: 'gone' } as any;
    const three = await runAcp(keeper, third.run);
    expect(three.resumeId).not.toBe('gone');
    expect(third.events.findLast(e => e.type === 'text')).toMatchObject({ text: expect.stringMatching(/^turn 1 on small-1, prompt \d{2,} long/) });
  }, 30_000);
});
