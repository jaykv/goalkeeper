/**
 * What `vet` drives: the real server and integrations with a scripted agent in place of a model,
 * a seeded repository and Bot, and the Vite dev server in front. Nothing here ships.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer as createHttp } from 'node:http';
import { join, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { createServer } from 'vite';
import { createApp } from '../../packages/server/src/app.ts';
import type { Universes } from '../../packages/server/src/universes.ts';
import { aguiAgent, toolCall } from '../agui-agent.ts';
import { gitRepo, product, until, useTool } from '../helpers.ts';

// What the "add a provider" flow connects to.
createHttp((_req, res) => res.end(JSON.stringify({ data: [{ id: 'tiny' }] }))).listen(5499, '127.0.0.1').unref();

// A workflow's web-call step reads it, on this machine.
process.env.WORKFLOWS_HTTP_PRIVATE = 'true';

const port = Number(process.argv[2] ?? 5399);
const token = 'vet-harness';
let change = 0;
let fetchedOnce = false;

const { kernel, call, data } = await product(async ({ session, prompt, files, emit, tools, toolHooks }) => {
  if (session.mode === 'bot-design' && tools.bots) {
    // First turn drafts the goal and asks for the number; an answer fills in the rest.
    const answered = prompt.includes('overdue');
    await useTool(tools.bots, 'bot_draft', {
      brief: answered
        ? {
            name: 'Invoice Bot', goal: 'Cash from customers arrives on time', measure: 'Under 5 invoices overdue at month end',
            process: 'The steps I take: every Monday I export unpaid invoices and chase anything past 14 days\nWhen two sources disagree, I trust: the bank feed',
            may: 'draft reminders, read the billing tool', askFirst: 'sending anything to a customer', never: 'changes an invoice or a price',
          }
        : { name: 'Invoice Bot', goal: 'Cash from customers arrives on time' },
      note: answered ? 'A measure command could count overdue invoices from your billing export; only you can write it.' : undefined,
    });
    emit({
      type: 'text',
      text: answered
        ? 'Got it: under 5 overdue at month end, the bank feed wins, and it never touches an invoice. The brief is ready for you to read and create.'
        : 'Chasing invoices is a step; the goal sounds like cash arriving on time. What number would tell you it is working: days to pay, or how many are overdue at month end?',
    });
    return;
  }
  if (session.mode === 'workflow-compose' && tools.workflows) {
    // Builds what was described in two drafts, so the page shows steps arriving.
    const fetch = { kind: 'http', title: 'Check the service', method: 'GET', url: 'https://status.example.com/api' };
    await useTool(tools.workflows, 'workflow_draft', { workflow: { name: 'Service watch', trigger: { kind: 'schedule', everyMinutes: 60 }, steps: [fetch] } });
    await new Promise(r => setTimeout(r, 300));
    await useTool(tools.workflows, 'workflow_draft', {
      note: 'Every hour it reads the status page with no model. Only when it is not "ok" does an agent look into why, and you hear about it in Needs you.',
      workflow: {
        name: 'Service watch',
        trigger: { kind: 'schedule', everyMinutes: 60 },
        steps: [
          fetch,
          {
            kind: 'branch', title: 'Is it down?', when: { value: '{{steps.check-the-service.status}}', is: 'not-equals', to: 'ok' },
            then: [
              { kind: 'agent', title: 'Find out why', prompt: 'The service reports:\n{{steps.check-the-service}}\nFind out why. Change nothing.', readOnly: true },
              { kind: 'report', title: 'Tell me', text: '{{last}}', to: 'needs-you' },
            ],
          },
        ],
      },
    });
    emit({ type: 'text', text: 'Drafted "Service watch".' });
  } else if (session.mode === 'dream') {
    const from = /<session id="([^"]+)" title="Add a health check"/.exec(prompt)?.[1] ?? /<session id="([^"]+)"/.exec(prompt)![1]!;
    const evidence = { session: from, quote: 'All 12 tests pass' };
    emit({
      type: 'text',
      text: `\`\`\`json\n${JSON.stringify({
        journal: 'The health check was added and its tests pass. Nobody has said where it should listen.',
        notes: [{ op: 'add', topic: 'testing', text: 'The suite has 12 tests', evidence }],
        insights: [{ title: 'No measure is set', detail: 'Nothing shows whether the change helped.' }],
      })}\n\`\`\``,
    });
  } else if (session.mode === 'wiki') {
    emit({
      type: 'text',
      text: [
        '# Overview',
        'A small web service with a health check. `src/server.ts` starts it; `test/` holds 12 tests.',
        '# Architecture',
        '```\nclient ──▶ src/server.ts ──▶ /healthz\n```',
        'Requests go to `src/server.ts`, which answers `/healthz` itself.',
        '# How to run and test',
        'Run `pnpm test`. The suite has 12 tests.',
      ].join('\n'),
    });
  } else if (session.mode === 'restate') {
    emit({
      type: 'text',
      text: `Here is your job as I understand it.\n\`\`\`json\n${JSON.stringify({
        report:
          'You want cash from customers to arrive on time: under 5 invoices overdue at month end. Each Monday I pull unpaid invoices, chase anything past 14 days, and trust the bank feed over the billing tool. I never email a customer a second reminder or change an invoice without asking you. First I would list every invoice past 14 days.',
        decisions: [
          {
            title: 'Last month a customer paid but still got a reminder. What should have stopped it?',
            detail: 'The bank feed showed the payment a day before the billing tool did.',
            options: [{ label: 'Check the bank feed first', recommended: true }, { label: 'Wait a day after the due date' }],
          },
        ],
      })}\n\`\`\``,
    });
  } else if (session.mode === 'lead') {
    // It draws itself a page for what the code cannot tell it: when the service went down for real people.
    if (tools.pages)
      await useTool(tools.pages, 'bot_page', {
        page: 'outages',
        title: 'Outages people saw',
        spec: {
          root: 'page',
          elements: {
            page: { type: 'Stack', props: {}, children: ['intro', 'row'] },
            intro: { type: 'Text', props: { text: 'Health checks miss what customers notice. Log an outage here and I will match it to the deploys and logs from that hour.' } },
            row: { type: 'Stack', props: { direction: 'row' }, children: ['form-card', 'side'] },
            'form-card': { type: 'Card', props: { title: 'Report an outage' }, children: ['form'] },
            form: {
              type: 'Form',
              props: {
                log: 'outages', submit: 'Log it', wake: true,
                fields: [
                  { name: 'when', label: 'When it started', kind: 'when', required: true },
                  { name: 'what', label: 'What people saw', kind: 'long', required: true },
                  { name: 'who', label: 'Customer or order ID', kind: 'text' },
                  { name: 'severity', label: 'How bad', kind: 'choice', options: ['slow', 'errors for some', 'down for everyone'] },
                ],
              },
            },
            side: { type: 'Card', props: { title: 'Lately' }, children: ['stats', 'log', 'look'] },
            stats: { type: 'Stack', props: { direction: 'row' }, children: ['s1', 's2'] },
            s1: { type: 'Stat', props: { label: 'Uptime this week', value: '99.2%', tone: 'warning' } },
            s2: { type: 'Stat', props: { label: 'Checks failing', value: '0', tone: 'good' } },
            log: { type: 'Log', props: { log: 'outages', title: 'Reported outages', limit: 5 } },
            look: { type: 'Wake', props: { label: 'Look into the latest one now', note: 'Match the latest reported outage to deploys and logs from that hour, and tell me the likely cause.' } },
          },
        },
      });
    emit({
      type: 'text',
      text: `The health check is missing.\n\`\`\`json\n${JSON.stringify({
        report: 'There is no health check, so a broken deploy goes unnoticed.',
        delegate: [{ title: 'Add a health check', task: 'Add one', expectation: 'The service reports its health' }],
        decisions: [
          {
            title: 'Where should it listen?',
            detail: 'This decides what the load balancer calls.',
            options: [{ label: 'On /healthz', recommended: true }, { label: 'On /status' }],
          },
        ],
      })}\n\`\`\``,
    });
  } else if (session.mode === 'helper' && tools.app) {
    // Keeper drives the window: takes you to the page, draws what it found, and points at the next step.
    await useTool(tools.app, 'app_go', { path: '/workflows', note: 'Your workflows' });
    if (tools.ui) {
      const el = (type: string, props: object, children: string[] = []) => ({ type, props, children });
      await useTool(tools.ui, 'ui_show', {
        panel: 'plan',
        spec: {
          root: 'card',
          elements: {
            card: el('Card', { title: 'Nightly tests' }, ['steps']),
            steps: el('Checklist', { items: [{ text: 'Every night at 2:00', done: true }, { text: 'Run pnpm test', done: true }, { text: 'Tell you only when it fails', done: false }] }),
          },
        },
      });
    }
    await useTool(tools.app, 'app_pin', { panel: 'plan', title: 'Draft: nightly tests' });
    const answer = await useTool(tools.app, 'app_ask', {
      title: 'Two things before I draft it',
      fields: [
        { id: 'when', label: 'When should it run?', kind: 'choice', options: ['Every night', 'Every hour', 'On every merge'] },
        { id: 'tell', label: 'Tell you when it passes too?', kind: 'yes-no' },
      ],
    });
    await useTool(tools.app, 'app_point', { target: 'New workflow', note: 'Or start one yourself here' });
    emit({ type: 'text', text: answer.text.includes('answered') ? 'Got it. Here are your workflows; the draft is beside us, and I will propose it when you say.' : 'Here are your workflows.' });
  } else if (prompt.startsWith('Clean the build') && toolHooks) {
    // Ask me first: this session asks before commands, so the agent stops and waits for a person.
    await call('POST', `/ask-first/sessions/${session.id}`, { level: 'commands' });
    const said = await toolHooks.before({ tool: 'Bash', input: { command: 'rm -rf build && npm run build', description: 'Clear the old build and make a fresh one' } });
    emit({ type: 'text', text: said.deny ? `Left the build alone (${said.deny}).` : 'Rebuilt from clean.' });
  } else if (prompt.startsWith('Fetch the release notes')) {
    // Fails the first time with nothing a fallback would retry, so Try again has something to do.
    if (!fetchedOnce) {
      fetchedOnce = true;
      throw new Error('The release notes page answered with an empty body');
    }
    emit({ type: 'text', text: 'Fetched them: three fixes, no breaking changes.' });
  } else if (prompt.startsWith('Show me everything')) {
    // One turn with each thing a runner can stream, at a pace a person can watch.
    const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
    const type = async (text: string, say: (piece: string) => void, pace = 25) => {
      for (const piece of text.match(/\S+\s*|\s+/g) ?? []) (say(piece), await wait(pace));
    };
    await type('The rate limiter keeps its counts in memory, so two servers each allow the full quota. A shared count fixes that. Redis is already here for sessions.', text => emit({ type: 'thinking', text }));
    emit({ type: 'thought', text: 'The rate limiter keeps its counts in memory, so two servers each allow the full quota. A shared count fixes that. Redis is already here for sessions.' });
    const reply = 'I will move the count to Redis, then check it under load with a helper.';
    await type(reply, text => emit({ type: 'delta', text }));
    emit({ type: 'text', text: reply });
    emit({ type: 'step', verb: 'Planned', target: '0 of 3 done', output: '→ Share the count\n○ Check it under load\n○ Run the tests' });
    const content = Array.from({ length: 14 }, (_, i) => `  // ${i + 1}. count a request, and forget it after the window`).join('\n');
    emit({ type: 'call', id: 'w1', tool: 'Write' });
    await type(JSON.stringify({ file_path: `${session.workdir}/src/limit.ts`, content }), text => emit({ type: 'call-args', id: 'w1', text }), 12);
    emit({ type: 'call-ready', id: 'w1', input: { file_path: `${session.workdir}/src/limit.ts`, content } });
    await wait(300);
    emit({ type: 'step', id: 'w1', verb: 'Wrote', target: 'src/limit.ts', output: content.split('\n').map(l => `+ ${l}`).join('\n') });
    emit({ type: 'step', verb: 'Planned', target: '1 of 3 done', output: '✓ Share the count\n→ Check it under load\n○ Run the tests' });
    emit({ type: 'call', id: 'a1', tool: 'Task' });
    emit({ type: 'call-ready', id: 'a1', input: { description: 'Load test the limiter' }, subagent: 'Load tester' });
    await type('Sending 500 requests from two servers.', text => emit({ type: 'delta', text, agent: 'a1' }), 60);
    emit({ type: 'text', text: 'Sending 500 requests from two servers.', agent: 'a1' });
    emit({ type: 'call', id: 'a2', tool: 'Bash', agent: 'a1' });
    emit({ type: 'call-ready', id: 'a2', input: { command: 'npm run load', description: 'Send 500 requests' } });
    for (let i = 1; i <= 10; i++) (emit({ type: 'call-output', id: 'a2', text: `${i * 50} sent, ${Math.min(i * 50, 100)} allowed\n` }), await wait(250));
    emit({ type: 'step', id: 'a2', verb: 'Ran', target: 'npm run load', output: '500 sent, 100 allowed' });
    emit({ type: 'step', id: 'a1', verb: 'Delegated', target: 'Load test the limiter', output: 'Both servers together allowed **100** of 500, which is the quota.' });
    emit({ type: 'call', id: 't1', tool: 'Bash' });
    emit({ type: 'call-ready', id: 't1', input: { command: 'npm test', description: 'Run the tests' } });
    await wait(700);
    emit({ type: 'step', id: 't1', verb: 'Ran', target: 'npm test', output: '1 failed: limit.test.ts', call: { tool: 'Bash', failed: true } });
    emit({ type: 'compacted' });
    emit({ type: 'step', verb: 'Planned', target: '3 of 3 done', output: '✓ Share the count\n✓ Check it under load\n✓ Run the tests' });
    const end = 'Both servers now share one count. One old test expected the bug; I left it for you to look at.';
    await type(end, text => emit({ type: 'delta', text }));
    emit({ type: 'text', text: end });
    return { inputTokens: 48_200, outputTokens: 2_300, costUsd: 0.21, contextTokens: 61_000, contextWindow: 200_000 };
  } else if (prompt.startsWith('Show me the weather') && tools.weather) {
    const said = await useTool(tools.weather, 'forecast', { city: 'Oslo' });
    emit({ type: 'step', verb: 'forecast', target: 'Oslo', output: said.text });
    emit({ type: 'text', text: 'This is the week in Oslo. Press Look again for a newer one.' });
  } else if (prompt.startsWith('What is wrong in this picture')) {
    // Looks at what came with the message, takes a picture of its own, and says where its answer comes from.
    const mine = files.find(f => f.type.startsWith('image/'));
    emit({ type: 'step', verb: 'Read', target: mine?.name ?? 'nothing attached' });
    if (mine) emit({ type: 'step', verb: 'Took', target: 'a picture of the page now', pictures: [{ name: 'now.png', type: mine.type, data: mine.data().toString('base64') }] });
    emit({
      type: 'text',
      text: 'The button is pushed out of its row when the label is long. Letting the row wrap fixes it.',
      sources: [
        { title: 'flex-wrap', url: 'https://developer.mozilla.org/docs/Web/CSS/flex-wrap', quote: 'The flex-wrap CSS property sets whether flex items are forced onto one line or can wrap onto multiple lines.' },
        { title: 'docs/buttons.md', quote: 'Rows of buttons wrap.' },
      ],
    });
  } else if (prompt.startsWith('Draft the release notes with me') && tools.draft && tools.questions) {
    // Stops to ask, then writes a shared draft a word at a time.
    const said = await useTool(tools.questions, 'ask_question', { title: 'Who will read them?', fields: [{ id: 'who', label: 'Who will read them?', kind: 'choice', options: ['Customers', 'Our own team'] }] });
    const value = `# Release notes\n\nFor: ${said.text.split(': ').at(-1)}\n\n- Two servers now share one request count.\n- Exports work in Safari again.\n- Sign-in is twice as fast on slow networks.\n`;
    emit({ type: 'call', id: 'd1', tool: 'mcp__draft__draft_write' });
    for (const piece of JSON.stringify({ key: 'Release notes', value }).match(/\S+\s*/g)!) {
      emit({ type: 'call-args', id: 'd1', text: piece });
      await new Promise(r => setTimeout(r, 70));
    }
    emit({ type: 'call-ready', id: 'd1', input: { key: 'Release notes', value } });
    await useTool(tools.draft, 'draft_write', { key: 'Release notes', value });
    emit({ type: 'step', id: 'd1', verb: 'Drafted', target: 'Release notes', output: 'Written. The person sees it.' });
    emit({ type: 'text', text: 'The first version is in the draft. Change anything you like and tell me when to go on.' });
  } else if (prompt.startsWith('Plan the launch with me') && tools.ui) {
    // Draws a form a component at a time; what the person sends back comes as the next message.
    const args = {
      surfaceId: 'launch-plan',
      components: [
        { id: 'root', component: 'Tabs', tabs: [{ title: 'Plan', child: 'plan' }, { title: 'Last launch', child: 'last' }] },
        { id: 'plan', component: 'Column', children: ['title', 'name', 'when', 'who', 'share', 'tell', 'line', 'items', 'row'] },
        { id: 'title', component: 'Text', variant: 'h3', text: 'When do we launch?' },
        { id: 'name', component: 'TextField', label: 'Name of the release', value: { path: '/plan/name' }, checks: [{ condition: { call: 'required', args: { value: { path: '/plan/name' } } }, message: 'Give it a name' }] },
        { id: 'when', component: 'DateTimeInput', label: 'Day', value: { path: '/plan/day' }, enableDate: true },
        { id: 'who', component: 'ChoicePicker', label: 'First to get it', value: { path: '/plan/who' }, options: [{ label: 'Us', value: 'team' }, { label: 'Early users', value: 'early' }, { label: 'Everyone', value: 'all' }] },
        { id: 'share', component: 'Slider', label: 'Share of users, in percent', value: { path: '/plan/share' }, min: 0, max: 100 },
        { id: 'tell', component: 'CheckBox', label: 'Write to customers', value: { path: '/plan/tell' } },
        { id: 'line', component: 'Divider' },
        { id: 'items', component: 'List', children: { componentId: 'item', path: '/ready' } },
        { id: 'item', component: 'Row', children: ['mark', 'what'] },
        { id: 'mark', component: 'Icon', name: 'check' },
        { id: 'what', component: 'Text', text: { path: 'what' } },
        { id: 'row', component: 'Row', justify: 'end', children: ['later', 'go'] },
        { id: 'later', component: 'Button', variant: 'borderless', child: 'later-text', action: { event: { name: 'not_yet' } } },
        { id: 'later-text', component: 'Text', text: 'Not yet' },
        { id: 'go', component: 'Button', variant: 'primary', child: 'go-text', checks: [{ condition: { call: 'required', args: { value: { path: '/plan/name' } } }, message: 'Give it a name first' }], action: { event: { name: 'schedule_launch', context: { name: { path: '/plan/name' }, day: { path: '/plan/day' }, who: { path: '/plan/who' }, share: { path: '/plan/share' } } } } },
        { id: 'go-text', component: 'Text', text: 'Schedule it' },
        { id: 'last', component: 'Row', children: ['stat', 'bars'] },
        { id: 'stat', component: 'Stat', label: 'Errors in the first hour', value: '3', tone: 'good' },
        { id: 'bars', component: 'Bars', title: 'Sign-ups a day', items: [{ label: 'Before', value: 120 }, { label: 'After', value: 190 }] },
      ],
      data: { plan: { name: '', day: '2027-01-12', who: ['early'], share: 20, tell: true }, ready: [{ what: 'Tests pass' }, { what: 'Rollback tried' }] },
    };
    emit({ type: 'call', id: 'a2', tool: 'mcp__ui__render_a2ui' });
    for (const piece of JSON.stringify(args).match(/[^}]*\}*,?/g)!) {
      emit({ type: 'call-args', id: 'a2', text: piece });
      await new Promise(r => setTimeout(r, 50));
    }
    emit({ type: 'call-ready', id: 'a2', input: args });
    const drawn = await useTool(tools.ui, 'render_a2ui', args);
    emit({ type: 'step', id: 'a2', verb: 'Drew', target: 'launch plan', output: drawn.text });
    emit({ type: 'text', text: 'Fill this in and I will schedule it.' });
  } else if (prompt.startsWith('A2UI user action:')) {
    const { context } = JSON.parse(prompt.slice(prompt.indexOf('\n'))) as { context: { name?: string; day?: string } };
    if (tools.ui && context.name) await useTool(tools.ui, 'render_a2ui', { surfaceId: 'launch-plan', components: [{ id: 'root', component: 'Card', child: 'done' }, { id: 'done', component: 'Text', text: `**${context.name}** goes out on ${context.day}.` }] });
    emit({ type: 'text', text: context.name ? 'Scheduled.' : 'Fine, not yet.' });
  } else if (prompt.startsWith('Try the')) {
    // Two ways side by side; the bigger score wins.
    writeFileSync(join(session.workdir, 'score'), prompt.includes('bold') ? '7\n' : '4\n');
    emit({ type: 'text', text: prompt.includes('bold') ? 'Rewrote the hot path.' : 'Cached one lookup.' });
  } else if (/Round (\d+)/.test(prompt)) {
    // A workflow hillclimbing: rounds 1 and 2 raise the score, round 3 lowers it and is undone.
    const round = Number(/Round (\d+)/.exec(prompt)![1]);
    writeFileSync(join(session.workdir, 'score'), `${round === 3 ? 0 : round + 1}\n`);
    emit({ type: 'text', text: `Round ${round}: tried a change.` });
  } else {
    if (session.mode === 'normal') {
      emit({ type: 'thought', text: 'There is no health endpoint yet. Check what the tests cover first, then add /healthz and a test for it.\n\nThe load balancer only needs a 200, so the body can stay small.' });
      emit({ type: 'step', verb: 'Planned', target: '0 of 3 done', output: '→ See what the tests cover\n○ Add /healthz\n○ Test it' });
      emit({ type: 'step', verb: 'Ran', target: 'npm test', output: '12 passed' });
      writeFileSync(join(session.workdir, 'health'), `ok ${++change}\n`);
      emit({ type: 'step', verb: 'Edited', target: 'health', output: `- ok ${change - 1}\n+ ok ${change}` });
      if (tools.ui) {
        const el = (type: string, props: object, children: string[] = []) => ({ type, props, children });
        await useTool(tools.ui, 'ui_show', {
          panel: 'checks',
          spec: {
            root: 'card',
            elements: {
              card: el('Card', { title: 'Checks' }, ['stats', 'bars', 'table', 'reply']),
              stats: el('Stack', { direction: 'row' }, ['passed', 'time']),
              passed: el('Stat', { label: 'Passed', value: '12', tone: 'good' }),
              time: el('Stat', { label: 'Seconds', value: '4.2' }),
              bars: el('Bars', { items: [{ label: 'unit', value: 9 }, { label: 'end to end', value: 3 }] }),
              table: el('Table', { columns: ['Route', 'Status'], rows: [['/healthz', '200']] }),
              reply: el('Reply', { label: 'Run again', say: 'Run the checks again' }),
            },
          },
        });
      }
    }
    emit({ type: 'step', verb: 'Planned', target: '3 of 3 done', output: '✓ See what the tests cover\n✓ Add /healthz\n✓ Test it' });
    emit({ type: 'text', text: 'Added the health check. All 12 tests pass.' });
    return { inputTokens: 12_400, outputTokens: 1_800, costUsd: 0.06 };
  }
}, { universes: true, remote: true });

// The integrations that are off by default are on here, so their screens are checked too.
for (const id of ['browser-use', 'issue-triggers', 'voice']) await kernel.setEnabled(id, true);

// One of your own integrations, as Keeper writes them, with a screen and no interface code.
await (kernel as unknown as Universes).rewrite('home', () => {
  const dir = join(data, 'integrations', 'deploy-tally');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'integration.json'), JSON.stringify({ id: 'deploy-tally', name: 'Deploy tally', description: 'Deploys by day', requires: [], screens: [{ id: 'week', label: 'Deploys this week' }] }));
  writeFileSync(
    join(dir, 'server.mjs'),
    `export default ctx => ctx.route('GET', '/deploy-tally/screens/week', () => ({ root: 'card', elements: {
  card: { type: 'Card', props: { title: 'This week' }, children: ['total', 'days'] },
  total: { type: 'Stat', props: { label: 'Deploys', value: '9', tone: 'good' } },
  days: { type: 'Bars', props: { items: [{ label: 'Mon', value: 2 }, { label: 'Tue', value: 4 }, { label: 'Wed', value: 3 }] } },
} }));`,
  );
});
await kernel.setEnabled('deploy-tally', true);

// Two repositories, so a flow that merges cannot change what the screens show.
const wake = async (name: string, goal: string, gates: { name: string; command: string }[] = []) => {
  const { id: repoId } = await call('POST', '/repos', { path: gitRepo() });
  for (const gate of gates) await call('POST', '/gates', { repoId, layer: 'tests', ...gate });
  const bot = await call('POST', '/bots', { name, repoId, runner: 'scripted', goal, measure: 'Every request is answered' });
  await call('POST', `/bots/${bot.id}/wake`, {});
};
// One gate fails once and passes when tried again on the same code, so Overview shows a flaky gate.
await wake('Uptime Bot', 'The service stays up', [
  { name: 'Health check', command: 'if [ -f .tried ]; then exit 0; fi; touch .tried; exit 1' },
  { name: 'Unit tests', command: 'true' },
]);
await until(async () => (await call<{ title: string }[]>('GET', '/decisions')).filter(d => !d.title.startsWith('Flaky gate')).length === 3);
await call('POST', '/dreams/settings', { everySessions: 0 });
const [seeded] = await call<{ id: string }[]>('GET', '/repos');
await call('POST', '/dreams', { repoId: seeded!.id });
// Its work goes to GitHub, so a session shows Open PR.
await call('POST', `/code-hosts/repos/${seeded!.id}`, { host: 'github' });
await until(async () => (await call<{ dreams: { status: string }[] }>('GET', '/dreams')).dreams[0]?.status === 'done');
await call('POST', '/principles', { kind: 'principle', text: 'Say how you know' });
await call('POST', '/gates', { repoId: seeded!.id, name: 'Score is a number', layer: 'tests', command: 'grep -qE "^[0-9]+$" score' });
// Mutation testing ran once (a stand-in for cargo-mutants), so Overview shows a score and Needs you one card of missed bugs.
const mutation = await call<{ id: string }>('POST', '/gates/mutation', {
  repoId: seeded!.id,
  tool: 'cargo-mutants',
  everyDays: 7,
  command: "mkdir -p mutants.out && printf 'src/health.rs:14:9: replace check -> bool with true\\nsrc/health.rs:31:17: replace > with >= in retry_after\\n' > mutants.out/missed.txt && seq 9 > mutants.out/caught.txt",
});
await call('POST', `/gates/mutation/${mutation.id}/run`, {});
await until(async () => (await call<{ runs: unknown[] }>('GET', '/gates/mutation')).runs.length === 1);
await call('POST', '/knowledge', { title: 'How we test', body: 'Run pnpm test before saying something works. The suite has 12 tests.' });
await call('POST', '/knowledge', { title: 'Staging deploys', body: 'Staging deploys go through make stage, never by hand.', reach: 'lookup' });
await call('POST', '/knowledge', { kind: 'playbook', title: 'fix', body: 'Reproduce the bug with a failing test first, then fix it.' });
await kernel.setEnabled('wiki', true);
await call('POST', `/wiki/${seeded!.id}`, { runner: 'scripted' });
await call('POST', '/taste', { text: 'Small, reviewable changes over one big one' });
await call('POST', '/taste', { text: 'Plain words in the interface, no jargon' });
await call('POST', '/board/messages', { channel: 'deploys', text: 'www is live' });
const { id: spare } = await call('POST', '/repos', { path: gitRepo() });
await call('POST', '/bots', { name: 'Flow Bot', repoId: spare, runner: 'scripted', goal: 'Spare', measure: 'none' });

// Workflows: one waiting for your approval, one that hillclimbed a measure.
const { id: workflowRepo } = await call('POST', '/repos', { path: gitRepo() });
const ship = await call('POST', '/workflows', {
  name: 'Ship a fix',
  repoId: workflowRepo,
  steps: [
    { id: 'build', kind: 'agent', title: 'Build it', prompt: 'Fix the health endpoint' },
    { id: 'tests', kind: 'check', title: 'Health file exists', command: 'test -f health', onFail: 'fix' },
    { id: 'ok', kind: 'approval', title: 'Merge the fix', merge: true },
  ],
});
const climb = await call('POST', '/workflows', {
  name: 'Score climber',
  repoId: workflowRepo,
  trigger: { kind: 'schedule', everyMinutes: 1440 },
  steps: [
    { id: 'climb', kind: 'repeat', title: 'Raise the score', rounds: 5, patience: 1, measure: { command: 'cat score', direction: 'up' }, steps: [{ id: 'try', kind: 'agent', title: 'Try one improvement', prompt: 'Raise the score' }] },
  ],
});
const race = await call('POST', '/workflows', {
  name: 'Two ways',
  repoId: workflowRepo,
  steps: [
    {
      id: 'race', kind: 'parallel', title: 'Try two ways', pick: 'measure', measure: { command: 'cat score', direction: 'up' },
      branches: [[{ id: 'careful', kind: 'agent', title: 'Careful', prompt: 'Try the careful way' }], [{ id: 'bold', kind: 'agent', title: 'Bold', prompt: 'Try the bold way' }]],
    },
    { id: 'merge', kind: 'approval', title: 'Merge the winner', merge: true },
  ],
});
// No model anywhere: a web call, values picked out of it, and a branch.
const watcher = await call('POST', '/workflows', {
  name: 'Provider watcher',
  repoId: workflowRepo,
  trigger: { kind: 'schedule', everyMinutes: 30 },
  steps: [
    { kind: 'http', title: 'List models', method: 'GET', url: 'http://127.0.0.1:5499/models' },
    { kind: 'set', title: 'Pick out', values: { count: '{{steps.list-models.data.length}}', first: '{{steps.list-models.data.0.id}}' } },
    {
      kind: 'branch', title: 'Any models?', when: { value: '{{vars.count}}', is: 'above', to: '0' },
      then: [{ kind: 'run', title: 'Note it', command: 'echo "first model: $VAR_FIRST"' }],
      else: [{ kind: 'report', title: 'Tell me', text: 'The provider lists no models', to: 'needs-you' }],
    },
  ],
});
for (const wf of [ship, climb, race, watcher]) await call('POST', `/workflows/${wf.id}/run`, {});
await until(async () => (await call<{ status: string }[]>('GET', '/workflows/runs')).every(r => r.status !== 'running'));
// Set up already: the getting-started card would sit on every screen. Its own screen opens the guide.
await call('POST', '/onboarding', { dismissed: true });

// An MCP server whose tool comes with a page of its own.
await kernel.configure('mcp-servers', { GOALKEEPER_MCP_SERVERS: JSON.stringify({ weather: { command: process.execPath, args: [resolve(import.meta.dirname, '../mcp-app-server.mjs')] } }) });

// An AG-UI agent somewhere else, for sessions to run on: it writes a file through goalkeeper's tools, stops to ask, then answers.
const { url } = await aguiAgent(async (input, say) => {
  const last = input.messages.at(-1)!;
  const slowly = async (id: string, text: string, more: object = {}) => {
    say({ type: 'TEXT_MESSAGE_START', messageId: id, role: 'assistant', ...more });
    for (const delta of text.match(/\S+\s*/g)!) {
      say({ type: 'TEXT_MESSAGE_CONTENT', messageId: id, delta, ...more });
      await new Promise(r => setTimeout(r, 60));
    }
    say({ type: 'TEXT_MESSAGE_END', messageId: id, ...more });
  };
  if (input.resume?.length) return slowly(randomUUID(), `Packed for ${(input.resume[0]!.payload as { days?: number })?.days ?? 'a few'} days. The list is in packing.md.`);
  if (last.role === 'tool') return say({ type: 'RUN_FINISHED', outcome: { type: 'interrupt', interrupts: [{ id: randomUUID(), reason: 'input_required', message: 'How many days are you away?', responseSchema: { type: 'object', properties: { days: { type: 'integer', title: 'Days' } }, required: ['days'] } }] } });
  say({ type: 'REASONING_START', messageId: 'r' });
  say({ type: 'REASONING_MESSAGE_START', messageId: 'r', role: 'reasoning' });
  say({ type: 'REASONING_MESSAGE_CONTENT', messageId: 'r', delta: 'Oslo in January is cold: check the weather, then pack for it.' });
  say({ type: 'REASONING_MESSAGE_END', messageId: 'r' });
  say({ type: 'REASONING_END', messageId: 'r' });
  await slowly(randomUUID(), 'Let me check the weather in Oslo first.');
  say({ type: 'SUBAGENT_STARTED', subagentRunId: 's1', name: 'forecaster', description: 'Look up the forecast' });
  await slowly(randomUUID(), 'Snow, four below.', { subagentRunId: 's1' });
  say({ type: 'SUBAGENT_FINISHED', subagentRunId: 's1', result: 'Snow, -4°', outcome: { type: 'success' } });
  const task = { taskId: 't', toolName: 'price_watch', args: { topic: 'Trains to Oslo' } };
  say({ type: 'ACTIVITY_SNAPSHOT', messageId: 't', activityType: 'mastra-background-task', content: { ...task, status: 'running' }, replace: true });
  toolCall(randomUUID(), 'write_file', { path: 'packing.md', content: '- Coat\n- Boots\n- Gloves\n' }).forEach(say);
});
await call('POST', '/ag-ui-agents', { name: 'Travel agent', url, files: true });

const api = serve({ fetch: createApp(kernel, token).fetch, port: 0, hostname: '127.0.0.1' }, async info => {
  process.env.VITE_GOALKEEPER_DEV_TOKEN = token;
  const vite = await createServer({
    configFile: resolve(import.meta.dirname, '../../packages/web/vite.config.ts'),
    server: { port, host: 'localhost', proxy: { '/api': { target: `http://127.0.0.1:${info.port}`, changeOrigin: true } } },
  });
  await vite.listen();
  console.log(`vet harness on ${port}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => (api.close(), void kernel.stop().then(() => process.exit(0))));
}
