import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Decision, Session } from '@goalkeeper/sdk';
import type { RunRequest } from '../integrations/sessions/api.ts';
import type { Run } from '../integrations/workflows/api.ts';
import { checkWorkflow, holds, render } from '../integrations/workflows/define.ts';
import { callHttp, privateAddress } from '../integrations/workflows/http.ts';
import { gitRepo, product, until, useTool } from './helpers.ts';

let server: Server;
let base = '';
const heard: { url: string; body: string }[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => {
      heard.push({ url: req.url!, body });
      if (req.url === '/issues') return res.end(JSON.stringify({ items: [{ title: 'Crash on start', n: 3 }, { title: 'Typo', n: 1 }] }));
      if (req.url === '/none') return res.end(JSON.stringify({ items: [] }));
      if (req.url === '/broken') return (res.statusCode = 500), res.end('nope');
      res.end('ok');
    });
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.WORKFLOWS_HTTP_PRIVATE = 'true';
});
afterAll(() => {
  server.close();
  delete process.env.WORKFLOWS_HTTP_PRIVATE;
});

const ended = (call: (m: string, p: string) => Promise<any>, id: string) =>
  until(async () => {
    const run: Run = await call('GET', `/workflows/runs/${id}`);
    return run.status !== 'running' && run;
  });

describe('deterministic workflow steps', () => {
  it('fetches, picks out values, branches and runs a command with no model at all', async () => {
    const repo = gitRepo();
    let agents = 0;
    const { call, kernel } = await product(() => void agents++);
    const { id: repoId } = await call('POST', '/repos', { path: repo });
    const steps = (path: string) => [
      { kind: 'http', title: 'Fetch issues', method: 'GET', url: `${base}${path}` },
      { kind: 'set', title: 'Pick', values: { count: '{{steps.fetch-issues.items.length}}', top: '{{steps.fetch-issues.items.0.title}}' } },
      {
        kind: 'branch',
        title: 'Any issues',
        when: { value: '{{vars.count}}', is: 'above', to: '0' },
        then: [
          { kind: 'run', title: 'Shout', command: 'printf "%s (%s)" "$VAR_TOP" "$VAR_COUNT" | tr a-z A-Z' },
          { kind: 'http', title: 'Tell the service', method: 'POST', url: `${base}/hook`, body: '{"text": "{{last}}"}' },
        ],
        else: [{ kind: 'report', title: 'All clear', text: 'Nothing open', to: 'needs-you' }],
      },
    ];
    const wf = await call('POST', '/workflows', { name: 'Issues', repoId, steps: steps('/issues') });
    // Ids come from titles, so nobody has to make one up to wire steps together.
    expect(wf.steps.map((s: any) => s.id)).toEqual(['fetch-issues', 'pick', 'any-issues']);

    const run = await ended(call, (await call('POST', `/workflows/${wf.id}/run`, {})).id);
    expect([run.status, run.error]).toEqual(['done', undefined]);
    expect(run.vars).toEqual({ count: '2', top: 'Crash on start' });
    expect(run.outputs.shout).toBe('CRASH ON START (2)');
    expect(heard.at(-1)).toEqual({ url: '/hook', body: '{"text": "CRASH ON START (2)"}' });
    expect(run.steps['any-issues']!.note).toBe('Yes: 2');
    expect(run.steps['all-clear']).toMatchObject({ status: 'skipped', note: 'Not taken' });
    expect(run.steps['fetch-issues']!.note).toMatch(/^200 from http:\/\/127\.0\.0\.1/);

    await call('POST', `/workflows/${wf.id}`, { steps: steps('/none') });
    const quiet = await ended(call, (await call('POST', `/workflows/${wf.id}/run`, {})).id);
    expect(quiet.status).toBe('done');
    expect(quiet.steps.shout).toMatchObject({ status: 'skipped' });
    expect((await call<Decision[]>('GET', '/decisions')).some(d => d.detail === 'Nothing open')).toBe(true);
    expect(agents).toBe(0);
    await kernel.stop();
  });

  it('stops on a failing call or command, and names what failed', async () => {
    const { call, kernel } = await product(() => {});
    const { id: repoId } = await call('POST', '/repos', { path: gitRepo() });
    const wf = await call('POST', '/workflows', { name: 'Broken', repoId, steps: [{ kind: 'http', title: 'Call', url: `${base}/broken` }] });
    const run = await ended(call, (await call('POST', `/workflows/${wf.id}/run`, {})).id);
    expect(run.status).toBe('failed');
    expect(run.error).toMatch(/answered 500: nope/);
    const action = await call('POST', '/workflows', { name: 'Act', repoId, steps: [{ kind: 'action', title: 'Do', action: 'nobody.does', with: {} }] });
    const acted = await ended(call, (await call('POST', `/workflows/${action.id}/run`, {})).id);
    expect(acted.error).toMatch(/Nothing offers "nobody.does"/);
    await kernel.stop();
  });

  it('lets another integration offer an action: Slack posts from a step', async () => {
    process.env.SLACK_WEBHOOK_URL = `${base}/slack`;
    try {
      const { call, kernel } = await product(() => {});
      const actions = await call('GET', '/workflows/actions');
      expect(actions.map((a: any) => a.id)).toContain('slack.post');
      expect((await call('GET', '/workflows/guide')).text).toContain('slack.post: Posts a message');
      const { id: repoId } = await call('POST', '/repos', { path: gitRepo() });
      const wf = await call('POST', '/workflows', { name: 'Say', repoId, steps: [{ kind: 'action', title: 'Post', action: 'slack.post', with: { text: 'Hi <there> {{input}}' } }] });
      const run = await ended(call, (await call('POST', `/workflows/${wf.id}/run`, { input: 'all' })).id);
      expect(run.status).toBe('done');
      expect(run.outputs.post).toBe('Posted to Slack');
      expect(JSON.parse(heard.find(h => h.url === '/slack')!.body).text).toBe('Say: Hi &lt;there&gt; all');
      await kernel.stop();
    } finally {
      delete process.env.SLACK_WEBHOOK_URL;
    }
  });

  it('has an agent draft a workflow from a description, checked, for the person to save', async () => {
    const replies: { text: string; failed: boolean }[] = [];
    const p = await product(async ({ tools, emit }: RunRequest) => {
      replies.push(await useTool(tools.workflows!, 'workflow_guide', {}));
      replies.push(await useTool(tools.workflows!, 'workflow_read', { what: 'repos' }));
      // Wrong first: a parallel inside a branch; then an action nobody offers; then right.
      replies.push(await useTool(tools.workflows!, 'workflow_draft', { workflow: { name: 'Nightly', steps: [{ kind: 'branch', title: 'B', when: { value: '{{last}}', is: 'empty' }, then: [{ kind: 'parallel', title: 'P', branches: [] }] }] } }));
      replies.push(await useTool(tools.workflows!, 'workflow_draft', { workflow: { name: 'Nightly', steps: [{ kind: 'action', title: 'A', action: 'nobody.does' }] } }));
      replies.push(await useTool(tools.workflows!, 'workflow_draft', {
        workflow: { name: 'Nightly tests', trigger: { kind: 'schedule', everyMinutes: 1440 }, steps: [{ kind: 'run', title: 'Tests', command: 'npm test', onFail: 'continue' }, { kind: 'agent', title: 'Explain', prompt: 'Explain:\n{{steps.tests}}', readOnly: true }] },
        note: 'Runs the tests nightly and explains them.',
      }));
      emit({ type: 'text', text: 'Drafted.' });
    });
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    const started = await p.call('POST', '/workflows/compose', { description: 'run my tests every night and explain failures', repoId });
    const done = await until(async () => {
      const d = await p.call('GET', `/workflows/drafts/${started.id}`);
      return d.status === 'ready' && d;
    });
    expect(replies.map(r => r.failed)).toEqual([false, false, true, true, false]);
    expect(replies[0]!.text).toContain('branch {when');
    expect(replies[2]!.text).toContain('cannot go inside another step');
    expect(replies[3]!.text).toContain('No integration offers "nobody.does"');
    expect(done).toMatchObject({ versions: 1, note: 'Runs the tests nightly and explains them.', reply: 'Drafted.' });
    expect(done.draft).toMatchObject({ name: 'Nightly tests', repoId, trigger: { kind: 'schedule', everyMinutes: 1440 } });
    expect(done.draft.steps.map((s: any) => s.id)).toEqual(['tests', 'explain']);
    // Drafting saves nothing: that is the person's to do.
    expect(await p.call('GET', '/workflows')).toEqual([]);
    // Its session is the builder's own, out of the person's lists.
    const session = (await p.call<Session[]>('GET', '/sessions')).find(s => s.id === done.sessionId);
    expect(session?.hidden ?? true).toBe(true);
    await p.kernel.stop();
  });

  it('checks a draft without saving it', async () => {
    const { call, kernel } = await product(() => {});
    await call('POST', '/repos', { path: gitRepo() });
    expect(await call('POST', '/workflows/check', { name: 'X', steps: [{ kind: 'set', title: 'S', values: { 'bad name': '1' } }] })).toMatchObject({ ok: false, problem: expect.stringContaining('not a name') });
    expect(await call('POST', '/workflows/check', { name: 'X', steps: [{ kind: 'set', title: 'S', values: { a: '1' } }] })).toMatchObject({ ok: true, workflow: { steps: [{ id: 's', kind: 'set' }] } });
    expect(await call('GET', '/workflows')).toEqual([]);
    await kernel.stop();
  });
});

describe('templates and conditions', () => {
  const values = { input: '{"user": {"name": "Ada"}}', last: '[1,2,3]', steps: { fetch: '{"items": [{"title": "A"}]}', plain: 'text' }, vars: { n: '5' } };
  it('goes into JSON by path, and leaves what it does not know', () => {
    expect(render('{{input.user.name}} {{last.length}} {{steps.fetch.items.0.title}} {{vars.n}}', values)).toBe('Ada 3 A 5');
    expect(render('{{steps.fetch.items.9.title}}|{{steps.plain.x}}|{{steps.plain}}', values)).toBe('||text');
    expect(render('{{steps.missing}} {{nope}}', values)).toBe('{{steps.missing}} {{nope}}');
  });
  it('tests values', () => {
    expect(holds({ value: '', is: 'above', to: '0' }, '3')).toBe(true);
    expect(holds({ value: '', is: 'above', to: '0' }, '')).toBe(false);
    expect(holds({ value: '', is: 'empty' }, '[]')).toBe(true);
    expect(holds({ value: '', is: 'contains', to: 'FAIL' }, 'it failed')).toBe(true);
    expect(holds({ value: '', is: 'matches', to: '^v\\d+' }, 'v12')).toBe(true);
  });
  it('refuses a bad branch or call', () => {
    const wf = (step: object) => () => checkWorkflow({ name: 'x', repoId: 'r', steps: [step] });
    expect(wf({ kind: 'branch', title: 'B', when: { value: '{{last}}', is: 'matches', to: '(' }, then: [{ kind: 'report', title: 'R', text: 'x' }] })).toThrow('not a pattern');
    expect(wf({ kind: 'branch', title: 'B', when: { value: '{{last}}', is: 'above', to: 'x' }, then: [{ kind: 'report', title: 'R', text: 'x' }] })).toThrow('number');
    expect(wf({ kind: 'http', title: 'H', url: 'file:///etc/passwd' })).toThrow('http://');
    expect(wf({ kind: 'http', title: 'H', method: 'TRACE', url: 'https://x' })).toThrow('method');
    expect(wf({ kind: 'action', title: 'A', action: 'Slack post' })).toThrow('<integration>.<verb>');
  });
  it('keeps web calls off this machine and its network unless allowed', async () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '192.168.0.1', '172.20.0.1', '::1', '::ffff:127.0.0.1', 'fd00::1']) expect(privateAddress(ip)).toBe(true);
    for (const ip of ['8.8.8.8', '172.32.0.1', '2606:4700::1']) expect(privateAddress(ip)).toBe(false);
    await expect(callHttp({ method: 'GET', url: `${base}/issues` })).rejects.toThrow('private network');
    await expect(callHttp({ method: 'GET', url: 'http://user:pw@example.com' })).rejects.toThrow('header');
    expect((await callHttp({ method: 'GET', url: `${base}/issues` }, { allowPrivate: true })).status).toBe(200);
  });
});
