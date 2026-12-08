import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bwrapPath, parseAgents, runAcp, wrapped } from '../integrations/runner-acp/api.ts';
import type { RunnerEvent, RunRequest } from '../integrations/sessions/api.ts';

const fixture = resolve(import.meta.dirname, 'fixtures/acp-agent.mjs');

function request(over: Partial<RunRequest> = {}) {
  const workdir = realpathSync(mkdtempSync(join(tmpdir(), 'gk-acp-')));
  const events: RunnerEvent[] = [];
  const asked: string[] = [];
  const run: RunRequest = {
    session: { workdir } as any,
    prompt: 'Add a file',
    instructions: '',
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
});
