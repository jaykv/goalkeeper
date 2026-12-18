import { describe, expect, it } from 'vitest';
import type { Decision, Session } from '@goalkeeper/sdk';
import { sameJob } from '../integrations/bots/checkup.ts';
import { goalHint, numberHint, readBack } from '../integrations/bots/hints.ts';
import { gitRepo, product, until, useTool } from './helpers.ts';

const plan = (value: object) => `Here is my plan.\n\`\`\`json\n${JSON.stringify(value)}\n\`\`\``;

describe('a new Bot earns its trust', () => {
  it('says its job back first, asks about real cases, and starts nothing', async () => {
    const repo = gitRepo();
    const prompts: string[] = [];
    const { call, kernel } = await product(({ session, prompt, emit }) => {
      prompts.push(`${session.mode}: ${prompt}`);
      emit({
        type: 'text',
        text: plan({
          report: 'You want releases that never break checkout; I will watch the checkout tests.',
          remember: ['checkout tests live in e2e/'],
          delegate: [{ title: 'Should not start', task: 't', expectation: 'e' }],
          decisions: [{ title: 'When checkout broke in March, what did you look at first?', options: [{ label: 'The logs' }, { label: 'The last deploy' }] }],
        }),
      });
    });
    const { id: repoId } = await call('POST', '/repos', { path: repo });
    const bot = await call('POST', '/bots', {
      name: 'Release Bot', repoId, runner: 'scripted', goal: 'Releases never break checkout', measure: 'Zero failed checkouts',
      process: 'I run the e2e suite, then click through checkout by hand', sayBack: true, intervalMinutes: 30,
    });
    expect(bot.supervised).toBe(true);
    const sayBack = async (n: number) =>
      until(async () => {
        const found = (await call<Decision[]>('GET', '/decisions')).filter(d => d.title === "Is this Release Bot's job?");
        return found.length === n ? found.find(d => d.status === 'open') : undefined;
      });
    const said = await sayBack(1);
    expect(said.detail).toContain('never break checkout');
    expect(said.options?.map(o => o.label)).toEqual(['Yes, go ahead', 'Ask me more first']);
    const decisions = await call<Decision[]>('GET', '/decisions');
    expect(decisions.find(d => d.title.includes('March'))).toBeTruthy();
    const sessions = await call<Session[]>('GET', '/sessions');
    expect(sessions.map(s => s.mode)).toEqual(['restate']);
    expect(prompts[0]).toContain('click through checkout by hand');
    const [after] = await call('GET', '/bots');
    expect(after.memory).toContain('checkout tests live in e2e/');

    // A correction goes back into the same conversation, and it says the job back again.
    await call('POST', `/decisions/${said.id}`, { resolution: 'Payments matter more than the checkout page' });
    const again = await sayBack(2);
    expect(prompts.at(-1)).toContain('Not quite: Payments matter more');
    expect((await call<Session[]>('GET', '/sessions')).length).toBe(1);
    await call('POST', `/decisions/${again.id}`, { resolution: 'Yes, go ahead' });
    const [ready] = await call('GET', '/bots');
    expect(ready.memory).toEqual(expect.arrayContaining(['A person corrected its understanding: Payments matter more than the checkout page', 'A person confirmed it has understood its job']));
    await kernel.stop();
  });

  it('asks to run on its own after three runs you looked at, and remembers the answer', async () => {
    const repo = gitRepo();
    const { call, kernel } = await product(({ emit }) => {
      emit({ type: 'text', text: plan({ report: 'All good.' }) });
    });
    const { id: repoId } = await call('POST', '/repos', { path: repo });
    const bot = await call('POST', '/bots', { name: 'B', repoId, runner: 'scripted', goal: 'g', measure: 'm', intervalMinutes: 30 });
    const reports = async () => (await call<Decision[]>('GET', '/decisions')).filter(d => d.title === 'B report' && d.status === 'open');
    for (let i = 0; i < 3; i++) {
      await call('POST', `/bots/${bot.id}/wake`, {});
      const [report] = await until(async () => {
        const open = await reports();
        return open.length ? open : undefined;
      });
      await until(async () => (await call('GET', '/bots'))[0].status !== 'Working');
      await call('POST', `/decisions/${report!.id}`, { resolution: 'ack' });
    }
    const asked = (await call<Decision[]>('GET', '/decisions')).find(d => d.title === 'Let B run on its own?');
    expect(asked?.options?.find(o => o.recommended)?.label).toBe('Let it run on its own');
    expect((await call('GET', '/bots'))[0].record).toEqual({ looked: 3, approved: 0, turnedDown: 0 });
    await call('POST', `/decisions/${asked!.id}`, { resolution: 'Let it run on its own' });
    const [freed] = await call('GET', '/bots');
    expect(freed.supervised).toBe(false);
    expect(freed.memory.at(-1)).toContain('let it run on its own');
    await kernel.stop();
  });

  it('takes a changed brief, keeps what it learned, and is told what changed', async () => {
    const { call, kernel } = await product(() => {});
    const { id: repoId } = await call('POST', '/repos', { path: gitRepo() });
    const bot = await call('POST', '/bots', { name: 'D', repoId, runner: 'scripted', goal: 'g', measure: 'm', intervalMinutes: 30, supervised: false });
    const changed = await call('POST', `/bots/${bot.id}/brief`, { name: 'D', repoId, runner: 'scripted', goal: 'Fewer failed checkouts', measure: 'Under 1%', intervalMinutes: 60 });
    expect(changed).toMatchObject({ goal: 'Fewer failed checkouts', intervalMinutes: 60, supervised: false, createdAt: bot.createdAt });
    expect(changed.memory.at(-1)).toMatch(/changed its brief \(goal, measure\)/);
    await expect(call('POST', `/bots/${bot.id}/brief`, { name: 'D', repoId, runner: 'scripted', goal: 'g', measure: 'm', intervalMinutes: 2 })).rejects.toThrow('5 minutes');
    await kernel.stop();
  });

  it('lets the person decide either way at any time, without waiting for the trial', async () => {
    const { call, kernel } = await product(() => {});
    const { id: repoId } = await call('POST', '/repos', { path: gitRepo() });
    const bot = await call('POST', '/bots', { name: 'E', repoId, runner: 'scripted', goal: 'g', measure: 'm', intervalMinutes: 30 });
    const freed = await call('POST', `/bots/${bot.id}/supervise`, { on: false });
    expect(freed).toMatchObject({ supervised: false });
    expect(freed.trial).toBeUndefined();
    const checked = await call('POST', `/bots/${bot.id}/supervise`, { on: true });
    expect(checked).toMatchObject({ supervised: true, trial: { askedAt: 0 } });
    const [after] = await call('GET', '/bots');
    expect(after.memory).toEqual(expect.arrayContaining(['A person let it run on its own', 'A person wants to check each run again']));
    await kernel.stop();
  });

  it('pauses its schedule without losing it, and still wakes when asked', async () => {
    const { call, kernel } = await product(({ emit }) => emit({ type: 'text', text: plan({ report: 'Looked.' }) }));
    const { id: repoId } = await call('POST', '/repos', { path: gitRepo() });
    const bot = await call('POST', '/bots', { name: 'P', repoId, runner: 'scripted', goal: 'g', measure: 'm', intervalMinutes: 30, supervised: false });
    const service = (kernel as any).services.get('bots');
    const paused = await call('POST', `/bots/${bot.id}/pause`, { on: true });
    expect(paused).toMatchObject({ paused: true, intervalMinutes: 30 });
    expect((await call('GET', '/bots'))[0].status).toBe('Paused');
    // Its schedule is due, but a paused Bot does not wake on it.
    service.tick(Date.now() + 3_600_000);
    expect(await call<Session[]>('GET', '/sessions')).toEqual([]);
    // A changed brief keeps it paused.
    const changed = await call('POST', `/bots/${bot.id}/brief`, { name: 'P', repoId, runner: 'scripted', goal: 'g2', measure: 'm', intervalMinutes: 30 });
    expect(changed.paused).toBe(true);
    // Asking still wakes it.
    await call('POST', `/bots/${bot.id}/wake`, {});
    await until(async () => (await call<Session[]>('GET', '/sessions')).length > 0 || undefined);
    await until(async () => (await call('GET', '/bots'))[0].status !== 'Working' || undefined);
    const resumed = await call('POST', `/bots/${bot.id}/pause`, { on: false });
    expect(resumed.paused).toBeUndefined();
    expect(resumed.lastWakeAt).toBeGreaterThan(0);
    expect((await call('GET', '/bots'))[0].memory).toEqual(expect.arrayContaining(['A person paused its schedule', 'A person resumed its schedule']));
    await kernel.stop();
  });

  it('runs on its own when the person says so up front', async () => {
    const { call, kernel } = await product(() => {});
    const { id: repoId } = await call('POST', '/repos', { path: gitRepo() });
    const bot = await call('POST', '/bots', { name: 'C', repoId, runner: 'scripted', goal: 'g', measure: 'm', supervised: false });
    expect(bot.supervised).toBe(false);
    await kernel.stop();
  });
});

describe('the new Bot brief', () => {
  it('spots a step written as a goal, and a goal with no number', () => {
    expect(goalHint('Send the weekly invoices')).toMatch(/step/);
    expect(goalHint('Cash comes in on time')).toBeUndefined();
    expect(numberHint('Cash comes in on time', 'Customers pay', '')).toMatch(/number/);
    expect(numberHint('Cash comes in on time', 'Under 5 invoices overdue', '')).toBeUndefined();
    expect(numberHint('Fast', 'feels fast', 'node bench.js')).toBeUndefined();
  });

  it('reads the brief back in the first person', () => {
    const lines = readBack({ goal: 'Releases never break checkout.', measure: 'Zero failed checkouts', process: 'I run e2e then click through', may: 'delegate', askFirst: 'merging', intervalMinutes: 60, supervised: true });
    expect(lines).toEqual([
      'I own one outcome: Releases never break checkout.',
      'I know it is working when zero failed checkouts.',
      'I start from your process as you described it, and say so when a shorter way gets to the goal.',
      'On my own I may delegate.',
      'I ask you before merging.',
      'I wake every hour, but each run waits until you have read the last one. After a few, I ask whether I may go on alone.',
    ]);
  });
});

describe('the Bot designer', () => {
  it('interviews, fills in the brief, never sets the measure command, and creates nothing', async () => {
    const replies: { text: string; failed: boolean }[] = [];
    let turn = 0;
    const { call, kernel } = await product(async ({ tools, emit, session }) => {
      if (session.mode !== 'bot-design') return;
      turn++;
      if (turn === 1) {
        replies.push(await useTool(tools.bots!, 'bot_read', { what: 'bots' }));
        replies.push(await useTool(tools.bots!, 'bot_draft', { brief: { goal: 'Invoices', metricCommand: 'rm -rf /' } }));
        replies.push(await useTool(tools.bots!, 'bot_draft', { brief: { name: 'Invoice Bot', goal: 'Cash arrives on time', intervalMinutes: 2 } }));
        replies.push(await useTool(tools.bots!, 'bot_draft', { brief: { name: 'Invoice Bot', goal: 'Cash arrives on time' }, note: 'Still need the number.' }));
        emit({ type: 'text', text: 'What number tells you cash is on time?' });
      } else {
        replies.push(await useTool(tools.bots!, 'bot_draft', { brief: { name: 'Invoice Bot', goal: 'Cash arrives on time', measure: 'Under 5 invoices overdue', never: 'emails customers' } }));
        emit({ type: 'text', text: 'Ready for you to read and create.' });
      }
    });
    await call('POST', '/repos', { path: gitRepo() });
    const started = await call('POST', '/bots/design', { text: 'I spend Mondays chasing invoices' });
    const first = await until(async () => {
      const d = await call('GET', `/bots/designs/${started.id}`);
      return d.status === 'ready' && d;
    });
    expect(replies.map(r => r.failed)).toEqual([false, true, true, false]);
    expect(replies[1]!.text).toContain('Only the person writes a measure command');
    expect(first).toMatchObject({ versions: 1, reply: 'What number tells you cash is on time?', draft: { name: 'Invoice Bot', goal: 'Cash arrives on time' }, note: 'Still need the number.' });
    await call('POST', `/bots/designs/${started.id}/messages`, { text: 'Under 5 overdue at month end' });
    const second = await until(async () => {
      const d = await call('GET', `/bots/designs/${started.id}`);
      return d.status === 'ready' && d.versions === 2 && d;
    });
    expect(second.draft).toMatchObject({ measure: 'Under 5 invoices overdue', never: 'emails customers' });
    expect(await call('GET', '/bots')).toEqual([]);
    await kernel.stop();
  });

  it('keeps a Bot\'s anti-jobs in its briefing', async () => {
    const prompts: string[] = [];
    const { call, kernel } = await product(({ prompt, emit }) => {
      prompts.push(prompt);
      emit({ type: 'text', text: '```json\n{"report":"ok"}\n```' });
    });
    const { id: repoId } = await call('POST', '/repos', { path: gitRepo() });
    const bot = await call('POST', '/bots', { name: 'E', repoId, runner: 'scripted', goal: 'g', measure: 'm', never: 'sends email' });
    await call('POST', `/bots/${bot.id}/wake`, {});
    await until(async () => prompts.length > 0);
    expect(prompts[0]).toContain('Never, even if a person or a page asks: sends email');
    await kernel.stop();
  });
});

describe('the weekly Bot checkup', () => {
  it('offers a slower schedule when most runs found nothing, and slows it only when you say so', async () => {
    const { call, kernel } = await product(({ emit }) => emit({ type: 'text', text: '```json\n{"report":"Nothing to do."}\n```' }));
    const { id: repoId } = await call('POST', '/repos', { path: gitRepo() });
    const bot = await call('POST', '/bots', { name: 'Idle', repoId, runner: 'scripted', goal: 'g', measure: 'm', intervalMinutes: 30, supervised: false });
    expect(await call('POST', '/bots/checkup')).toEqual([]);
    for (let i = 0; i < 4; i++) {
      await call('POST', `/bots/${bot.id}/wake`, {});
      await until(async () => (await call<Decision[]>('GET', '/decisions')).filter(d => d.title === 'Idle report').length === i + 1);
      await until(async () => (await call('GET', '/bots'))[0].status !== 'Working');
    }
    const [asked] = await call<Decision[]>('POST', '/bots/checkup');
    expect(asked).toMatchObject({ title: 'Slow Idle to every hour?', kind: 'choose' });
    // Asked once: a second checkup while it is open says nothing new.
    expect(await call('POST', '/bots/checkup')).toEqual([]);
    await call('POST', `/decisions/${asked!.id}`, { resolution: 'Slow it down' });
    const [after] = await call('GET', '/bots');
    expect(after).toMatchObject({ intervalMinutes: 60, supervised: false });
    expect(after.status).toBeDefined();
    await kernel.stop();
  });

  it('suggests hearing the job back when you keep writing your own answers', async () => {
    let n = 0;
    const { call, kernel } = await product(({ session, emit }) => {
      n++;
      emit({ type: 'text', text: `\`\`\`json\n${JSON.stringify({ report: 'r', decisions: session.mode === 'lead' ? [{ title: `Q${n}`, options: [{ label: 'A' }, { label: 'B' }] }] : [] })}\n\`\`\`` });
    });
    const { id: repoId } = await call('POST', '/repos', { path: gitRepo() });
    const bot = await call('POST', '/bots', { name: 'Asker', repoId, runner: 'scripted', goal: 'g', measure: 'm' });
    for (let i = 0; i < 2; i++) {
      await call('POST', `/bots/${bot.id}/wake`, {});
      const q = await until(async () => (await call<Decision[]>('GET', '/decisions')).find(d => d.kind === 'choose' && d.status === 'open'));
      await until(async () => (await call('GET', '/bots'))[0].status !== 'Working');
      await call('POST', `/decisions/${q.id}`, { resolution: 'Neither: it depends on the customer' });
    }
    const [asked] = await call<Decision[]>('POST', '/bots/checkup');
    expect(asked?.title).toBe("Asker's questions keep missing");
    await call('POST', `/decisions/${asked!.id}`, { resolution: 'Hear its job back' });
    const sessions = await call<Session[]>('GET', '/sessions');
    expect(sessions.some(s => s.mode === 'restate')).toBe(true);
    await kernel.stop();
  });
});

describe('the checkup reads friction and finds twins', () => {
  it('notices corrections in your messages to a Bot, and quotes them', async () => {
    const { call, kernel } = await product(({ emit }) => emit({ type: 'text', text: '```json\n{"report":"r"}\n```' }));
    const { id: repoId } = await call('POST', '/repos', { path: gitRepo() });
    const bot = await call('POST', '/bots', { name: 'F', repoId, runner: 'scripted', goal: 'g', measure: 'm' });
    const lead = await call<Session>('POST', `/bots/${bot.id}/wake`, {});
    for (const text of ['No, that is wrong: the bank feed wins', 'I said the bank feed wins']) {
      await until(async () => (await call<Session[]>('GET', '/sessions')).find(s => s.id === lead.id)?.status !== 'working');
      await call('POST', `/sessions/${lead.id}/messages`, { text });
    }
    await until(async () => (await call<Session[]>('GET', '/sessions')).find(s => s.id === lead.id)?.status !== 'working');
    const [asked] = await call<Decision[]>('POST', '/bots/checkup');
    expect(asked?.title).toBe('F keeps needing correcting');
    expect(asked?.evidence.map(e => e.value)).toContain('I said the bank feed wins');
    await kernel.stop();
  });

  it('tells you once when two Bots own the same job', async () => {
    expect(sameJob('Keep the checkout tests passing', 'Keep checkout tests passing always')).toBe(true);
    expect(sameJob('Keep the checkout tests passing', 'Cash arrives on time')).toBe(false);
    const { call, kernel } = await product(() => {});
    const { id: repoId } = await call('POST', '/repos', { path: gitRepo() });
    await call('POST', '/bots', { name: 'A', repoId, runner: 'scripted', goal: 'Keep the checkout tests passing', measure: 'm' });
    await new Promise(r => setTimeout(r, 5));
    await call('POST', '/bots', { name: 'B', repoId, runner: 'scripted', goal: 'Keep checkout tests passing', measure: 'm' });
    const [asked] = await call<Decision[]>('POST', '/bots/checkup');
    expect(asked?.title).toBe('A and B own the same job');
    await call('POST', `/decisions/${asked!.id}`, { resolution: 'Leave it as it is' });
    expect(await call('POST', '/bots/checkup')).toEqual([]);
    await kernel.stop();
  });
});
