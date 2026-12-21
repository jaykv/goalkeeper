import { createServer } from 'node:http';
import { basename } from 'node:path';
import { createApp } from '../packages/server/src/app.ts';
import { readConfig } from '../packages/server/src/config.ts';
import { chmodSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Decision, Session } from '@goalkeeper/sdk';
import { parseHosts, parseRemote } from '../integrations/repos/hosts.ts';
import { typeOf } from '../integrations/browser-use/server.ts';
import { createParser } from '../integrations/runner-claude-code/parse.ts';
import { claudeArgs } from '../integrations/runner-claude-code/server.ts';
import { writeInside } from '../integrations/session-editor/write.ts';
import { gitRepo, product, tmp, until } from './helpers.ts';

type Product = Awaited<ReturnType<typeof product>>;
const settled = (p: Product, id: string) =>
  until(async () => {
    const s = await p.call<Session>('GET', `/sessions/${id}`);
    return s.status !== 'working' && s;
  });

describe('streaming', () => {
  it('shows the reply as it is written, then keeps only the finished text', async () => {
    let release!: () => void;
    const held = new Promise<void>(resolve => (release = resolve));
    const p = await product(async ({ emit }) => {
      emit({ type: 'delta', text: 'Hel' });
      emit({ type: 'delta', text: 'lo' });
      await held;
      emit({ type: 'text', text: 'Hello' });
    });
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    const { id } = await p.call<Session>('POST', '/sessions', { prompt: 'go', repoId, runner: 'scripted' });
    await until(async () => (await p.call('GET', `/sessions/${id}`)).partial === 'Hello');
    release();
    await settled(p, id);
    const done = await p.call('GET', `/sessions/${id}`);
    expect(done.partial).toBe('');
    expect(done.events.map((e: any) => e.type)).toEqual(['user', 'text', 'turn']);
    await p.kernel.stop();
  });

  it('reads Claude Code deltas, and says which are a subagent’s', () => {
    const events: any[] = [];
    const { line } = createParser('/w', e => events.push(e));
    const delta = (parent: string | null) =>
      JSON.stringify({ type: 'stream_event', parent_tool_use_id: parent, event: { delta: { type: 'text_delta', text: 'a' } } });
    line(delta(null));
    line(delta('sub'));
    expect(events).toEqual([{ type: 'delta', text: 'a' }, { type: 'delta', text: 'a', agent: 'sub' }]);
  });
});

describe('the editor', () => {
  it('commits your edit to the session branch', async () => {
    const repo = gitRepo();
    const p = await product(() => {});
    const { id: repoId } = await p.call('POST', '/repos', { path: repo });
    const { id } = await p.call<Session>('POST', '/sessions', { prompt: 'go', repoId, runner: 'scripted' });
    await settled(p, id);
    await p.call('POST', `/sessions/${id}/edit`, { path: 'score', content: '8\n' });
    expect((await p.call<Session>('GET', `/sessions/${id}`)).hasChanges).toBe(true);
    await p.call('POST', `/sessions/${id}/merge`, {});
    expect(readFileSync(join(repo, 'score'), 'utf8')).toBe('8\n');
    await p.kernel.stop();
  });

  it('writes nowhere outside the copy, nor into .git', () => {
    const work = tmp();
    const outside = tmp();
    mkdirSync(join(work, '.git'));
    symlinkSync(outside, join(work, 'door'));
    writeFileSync(join(outside, 'f'), 'safe');
    symlinkSync(join(outside, 'f'), join(work, 'link'));
    for (const path of ['../x', 'door/f', 'link', '.git/config', join(outside, 'f')]) {
      expect(() => writeInside(work, path, 'bad'), path).toThrow();
    }
    expect(readFileSync(join(outside, 'f'), 'utf8')).toBe('safe');
    writeInside(work, 'new.txt', 'ok');
    expect(readFileSync(join(work, 'new.txt'), 'utf8')).toBe('ok');
  });
});

describe('browser use', () => {
  it('hands the agent a browser only once switched on, and never in a read-only turn', async () => {
    const seen: string[][] = [];
    const p = await product(({ tools }) => void seen.push(Object.keys(tools)));
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    const go = async (mode: string) => {
      const { id } = await p.call<Session>('POST', '/sessions', { prompt: 'go', repoId, runner: 'scripted', mode });
      await settled(p, id);
    };
    await go('normal');
    await p.kernel.setEnabled('browser-use', true);
    // The scripted runner registers again on reload.
    await go('normal');
    await go('ask');
    // Read-only turns keep only the tools that merely show people things or read what they wrote.
    const shows = ['artifacts', 'draft', 'forks', 'knowledge', 'questions', 'ui'];
    expect(seen.map(t => t.sort())).toEqual([[...shows, 'board', 'memory'].sort(), [...shows, 'board', 'browser', 'memory'].sort(), shows]);
    await p.kernel.stop();
  });

  it('serves only screenshots and video, and passes the tool to Claude Code', () => {
    expect(typeOf('page-1.png')).toBe('image/png');
    // Playwright names its videos like this.
    expect(typeOf('page@bd55a0475573de6a.webm')).toBe('video/webm');
    expect(typeOf('v.webm')).toBe('video/webm');
    expect(typeOf('browser.json')).toBeUndefined();
    expect(typeOf('../x.png')).toBeUndefined();
    const args = claudeArgs(false, '', undefined, { browser: { command: 'node', args: [] } });
    expect(args[args.indexOf('--allowedTools') + 1]).toContain('mcp__browser');
  });
});

describe('investigators', () => {
  it('look separately, then one lead decides with what they found', async () => {
    const prompts: Record<string, string[]> = { investigate: [], lead: [] };
    const p = await product(({ session, prompt, emit }) => {
      prompts[session.mode]?.push(prompt);
      emit({
        type: 'text',
        text: session.mode === 'lead' ? '```json\n{"report":"ok"}\n```' : `finding ${prompts.investigate!.length}`,
      });
    });
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    const bot = await p.call('POST', '/bots', { name: 'B', repoId, runner: 'scripted', goal: 'g', measure: 'm', investigators: 2 });
    await p.call('POST', `/bots/${bot.id}/wake`, {});
    await until(async () => (await p.call<Decision[]>('GET', '/decisions')).length === 1);
    expect(prompts.investigate).toHaveLength(2);
    expect(prompts.investigate!.join()).not.toContain('finding');
    expect(prompts.lead).toHaveLength(1);
    expect(prompts.lead![0]).toContain('finding 1');
    expect(prompts.lead![0]).toContain('finding 2');
    await p.kernel.stop();
  });
});

describe('checkpoints', () => {
  it('put the files back to before a message, and tell the agent', async () => {
    let turn = 0;
    const prompts: string[] = [];
    const p = await product(({ session, prompt }) => {
      prompts.push(prompt);
      writeFileSync(join(session.workdir, 'score'), `${++turn + 1}\n`);
    });
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    const { id } = await p.call<Session>('POST', '/sessions', { prompt: 'one', repoId, runner: 'scripted' });
    await settled(p, id);
    await p.call('POST', `/sessions/${id}/messages`, { text: 'two' });
    const { workdir } = await settled(p, id);
    const second = (await p.call('GET', `/sessions/${id}`)).events.findLastIndex((e: any) => e.type === 'user');
    await p.call('POST', `/sessions/${id}/restore`, { eventIndex: second });
    expect(readFileSync(join(workdir, 'score'), 'utf8')).toBe('2\n');
    await expect(p.call('POST', `/sessions/${id}/restore`, { eventIndex: 99 })).rejects.toThrow('no checkpoint');
    await p.call('POST', `/sessions/${id}/messages`, { text: 'three' });
    await settled(p, id);
    expect(prompts.at(-1)).toContain('restored');
    await p.kernel.stop();
  });
});

describe('the network allowlist', () => {
  it('takes host names only, and reaches the sandbox settings', () => {
    expect(parseHosts('registry.npmjs.org, *.example.com')).toEqual(['registry.npmjs.org', '*.example.com']);
    for (const bad of ['*', 'https://x.com', 'x.com/path', 'localhost:4300', '*.com']) expect(() => parseHosts(bad), bad).toThrow();
    const args = claudeArgs(false, '', undefined, {}, { allowedHosts: ['a.io'], localServer: false });
    expect(JSON.parse(args[args.indexOf('--settings') + 1]!).sandbox.network).toEqual({ allowedDomains: ['a.io'], allowLocalBinding: false });
  });
});

describe('deployment', () => {
  it('refuses to listen beyond this machine without a real token and an https address', () => {
    const env = (extra: object) => ({ GOALKEEPER_HOST: '0.0.0.0', ...extra });
    expect(() => readConfig(env({}))).toThrow('GOALKEEPER_TOKEN');
    expect(() => readConfig(env({ GOALKEEPER_TOKEN: 'short' }))).toThrow('GOALKEEPER_TOKEN');
    const token = 'x'.repeat(32);
    expect(() => readConfig(env({ GOALKEEPER_TOKEN: token }))).toThrow('PUBLIC_URL');
    expect(() => readConfig(env({ GOALKEEPER_TOKEN: token, GOALKEEPER_PUBLIC_URL: 'http://g.example.com' }))).toThrow('https');
    expect(readConfig(env({ GOALKEEPER_TOKEN: token, GOALKEEPER_PUBLIC_URL: 'https://g.example.com' })).publicUrl?.host).toBe('g.example.com');
    expect(readConfig({}).host).toBe('127.0.0.1');
  });

  it('answers health checks openly and its public host only with the token', async () => {
    const p = await product(() => {});
    const app = createApp(p.kernel, 'secret', 'g.example.com');
    expect((await app.request('http://g.example.com/healthz')).status).toBe(200);
    expect((await app.request('http://g.example.com/api/repos', { headers: { host: 'g.example.com' } })).status).toBe(401);
    expect((await app.request('http://g.example.com/api/repos', { headers: { host: 'g.example.com', 'x-goalkeeper-token': 'secret' } })).status).toBe(200);
    await p.kernel.stop();
  });

  it('takes only git addresses that cannot run anything or carry a password', () => {
    expect(parseRemote('https://github.com/a/app.git')).toBe('app');
    expect(parseRemote('git@github.com:a/app.git')).toBe('app');
    for (const bad of ['ext::sh -c id', '--upload-pack=x', 'file:///etc', 'https://u:p@host/a.git', '/etc']) expect(() => parseRemote(bad), bad).toThrow();
  });
});

describe('an integration without its environment', () => {
  it('stays off, says what it needs, and the server runs', async () => {
    const p = await product(() => {});
    expect(p.kernel.list().find(i => i.id === 'slack')).toMatchObject({ active: false, missing: ['SLACK_WEBHOOK_URL'] });
    await p.kernel.stop();
  });

  it('Slack is told when something needs you, with markup escaped', async () => {
    const bodies: string[] = [];
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', c => (body += c));
      req.on('end', () => (bodies.push(JSON.parse(body).text), res.end('ok')));
    }).listen(0);
    process.env.SLACK_WEBHOOK_URL = `http://127.0.0.1:${(server.address() as any).port}`;
    try {
      const p = await product(({ emit }) => emit({ type: 'text', text: '```json\n{"report":"r","decisions":[{"title":"<!channel>?","options":[{"label":"a"},{"label":"b"}]}]}\n```' }));
      const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
      const bot = await p.call('POST', '/bots', { name: 'B', repoId, runner: 'scripted', goal: 'g', measure: 'm' });
      await p.call('POST', `/bots/${bot.id}/wake`, {});
      await until(async () => bodies.length >= 2);
      expect(bodies.join()).toContain('&lt;!channel&gt;');
      await p.kernel.stop();
    } finally {
      delete process.env.SLACK_WEBHOOK_URL;
      server.close();
    }
  });

  it('Linear starts one session per labelled issue', async () => {
    const server = createServer((_req, res) =>
      res.end(JSON.stringify({ data: { issues: { nodes: [{ identifier: 'ENG-1', title: 'Broken', description: 'x' }] } } })),
    ).listen(0);
    const repo = gitRepo();
    Object.assign(process.env, { LINEAR_RUNNER: 'scripted', LINEAR_API_KEY: 'k', LINEAR_REPOSITORY: basename(repo), LINEAR_API_URL: `http://127.0.0.1:${(server.address() as any).port}` });
    try {
      const prompts: string[] = [];
      const p = await product(({ prompt }) => void prompts.push(prompt));
      await p.call('POST', '/repos', { path: repo });
      expect(await p.call('POST', '/linear/check', {})).toEqual({ started: 1 });
      expect(await p.call('POST', '/linear/check', {})).toEqual({ started: 0 });
      await until(async () => prompts.length === 1);
      await p.kernel.stop();
    } finally {
      for (const key of ['LINEAR_RUNNER', 'LINEAR_API_KEY', 'LINEAR_REPOSITORY', 'LINEAR_API_URL']) delete process.env[key];
      server.close();
    }
  });
});

describe('browser notifications', () => {
  it('offers its key, keeps only real subscriptions, and forgets one on request', async () => {
    const p = await product(() => {});
    const info = await p.call<{ publicKey: string; subscribers: unknown[] }>('GET', '/web-push');
    expect(info.publicKey).toMatch(/^[\w-]{80,}$/);
    expect(info.subscribers).toEqual([]);
    await expect(p.call('POST', '/web-push/subscribers', { subscription: { endpoint: 'http://evil.example/x', keys: { p256dh: 'a', auth: 'b' } } })).rejects.toThrow('Not a push subscription');
    const subscription = { endpoint: 'https://push.example/abc', keys: { p256dh: 'p', auth: 'a' } };
    await p.call('POST', '/web-push/subscribers', { subscription, label: 'Chrome on Linux' });
    const listed = await p.call<{ subscribers: { label: string }[] }>('GET', '/web-push');
    expect(listed.subscribers.map(s => s.label)).toEqual(['Chrome on Linux']);
    // The endpoint is a credential: the list never shows it.
    expect(JSON.stringify(listed)).not.toContain('push.example');
    await p.call('POST', '/web-push/unsubscribe', { endpoint: subscription.endpoint });
    expect((await p.call<{ subscribers: unknown[] }>('GET', '/web-push')).subscribers).toEqual([]);
    await p.kernel.stop();
  });
});

describe('phone notifications', () => {
  it('sends ntfy what needs you with secrets, its own token included, already blanked out', async () => {
    const bodies: string[] = [];
    const server = createServer((req, res) => {
      let raw = '';
      req.on('data', c => (raw += c));
      req.on('end', () => {
        bodies.push(raw);
        res.end('{}');
      });
    });
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    Object.assign(process.env, { NTFY_TOPIC: 'a-long-unguessable-topic-0123', NTFY_TOKEN: 'tk_ntfy_0123456789', NTFY_SERVER: `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}` });
    const p = await product(() => {});
    try {
      await p.kernel.setEnabled('ntfy', true);
      const value = 'sk-live-0123456789abcdef';
      await p.call('POST', '/secrets', { name: 'API_KEY', value, expose: true });
      const box: import('../integrations/needs-you/api.ts').Inbox = (p.kernel as any).services.get('needs-you');
      box.add({ kind: 'approve', title: `Use ${value}?`, detail: `The agent wants to send ${value} upstream, then tk_ntfy_0123456789 too` });
      await until(async () => bodies.length > 0);
      expect(bodies[0]).toContain('[API_KEY]');
      expect(bodies.join('')).not.toContain(value);
      // An integration's own credential is blanked too, not only the secrets saved for agents.
      expect(bodies[0]).toContain('[NTFY_TOKEN]');
      expect(bodies.join('')).not.toContain('tk_ntfy_0123456789');
    } finally {
      await p.kernel.stop();
      server.close();
      delete process.env.NTFY_TOPIC;
      delete process.env.NTFY_SERVER;
      delete process.env.NTFY_TOKEN;
    }
  });
});

describe('snooze', () => {
  it('takes a decision out of the queue until a time, and brings it back early', async () => {
    const { call, kernel } = await product(() => {});
    const box: import('../integrations/needs-you/api.ts').Inbox = (kernel as any).services.get('needs-you');
    const d = box.add({ kind: 'read', title: 'Report', detail: '' });
    const until_ = Date.now() + 3_600_000;
    const snoozed = await call<Decision>('POST', `/decisions/${d.id}/snooze`, { until: until_ });
    expect(snoozed.snoozedUntil).toBe(until_);
    const { waitingNow } = await import('@goalkeeper/sdk');
    expect(waitingNow(snoozed)).toBe(false);
    expect(waitingNow(snoozed, until_ + 1)).toBe(true);
    await expect(call('POST', `/decisions/${d.id}/snooze`, { until: Date.now() + 90 * 86_400_000 })).rejects.toThrow('at most a month');
    // When the time comes it is back, and the notifiers hear of it again.
    const heard: string[] = [];
    (kernel as any).hooks.after('test', (await import('../integrations/needs-you/api.ts')).WakeHook, (x: Decision) => void heard.push(x.id));
    expect(box.wakeDue(until_ - 1)).toEqual([]);
    expect(box.wakeDue(until_).map(x => x.id)).toEqual([d.id]);
    await until(async () => heard.length > 0);
    expect(heard).toEqual([d.id]);
    await call('POST', `/decisions/${d.id}/snooze`, { until: until_ });
    const woken = await call<Decision>('POST', `/decisions/${d.id}/snooze`, { until: 0 });
    expect(woken.snoozedUntil).toBeUndefined();
    await call('POST', `/decisions/${d.id}`, { resolution: 'ack' });
    await expect(call('POST', `/decisions/${d.id}/snooze`, { until: until_ })).rejects.toThrow('settled');
    await kernel.stop();
  });
});
