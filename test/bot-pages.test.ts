import { describe, expect, it } from 'vitest';
import { gitRepo, product, until, useTool } from './helpers.ts';

const plan = '```json\n{"report":"ok"}\n```';
const visitsPage = {
  root: 'card',
  elements: {
    card: { type: 'Card', props: { title: 'Customer visits' }, children: ['form', 'log', 'look'] },
    form: {
      type: 'Form',
      props: {
        log: 'visits', title: 'Log a visit', wake: true,
        fields: [
          { name: 'customer', label: 'Customer email', kind: 'text', required: true },
          { name: 'waited', label: 'Minutes waited', kind: 'number' },
          { name: 'happy', label: 'Happy?', kind: 'yes-no' },
        ],
      },
      children: [],
    },
    log: { type: 'Log', props: { log: 'visits', title: 'Latest visits' }, children: [] },
    look: { type: 'Wake', props: { label: 'Look at the waits now', note: 'Find where the waits come from' }, children: [] },
  },
};

describe("a Bot's pages", () => {
  it('draws a page with a form, keeps only what the form asks for, and reads the log on waking', async () => {
    const prompts: string[] = [];
    const replies: { text: string; failed: boolean }[] = [];
    const instructions: string[] = [];
    const { call, kernel } = await product(async ({ session, prompt, tools, emit, instructions: told }) => {
      prompts.push(prompt);
      instructions.push(told);
      if (session.mode === 'lead' && prompts.length === 1) {
        replies.push(await useTool(tools.pages!, 'bot_page', { page: 'Bad Name!', spec: visitsPage }));
        replies.push(await useTool(tools.pages!, 'bot_page', { page: 'visits', spec: { root: 'x', elements: { x: { type: 'Script', props: {}, children: [] } } } }));
        replies.push(await useTool(tools.pages!, 'bot_page', { page: 'visits', title: 'Customer visits', spec: visitsPage }));
        replies.push(await useTool(tools.pages!, 'bot_page_patch', { page: 'visits', patches: [{ op: 'replace', path: '/elements/look/props/label', value: 'Look now' }] }));
      }
      emit({ type: 'text', text: plan });
    });
    const { id: repoId } = await call('POST', '/repos', { path: gitRepo() });
    const bot = await call('POST', '/bots', { name: 'Shop', repoId, runner: 'scripted', goal: 'Short waits', measure: 'Under 10 minutes' });
    expect(prompts).toEqual([]);
    await call('POST', `/bots/${bot.id}/wake`, {});
    await until(async () => (await call('GET', '/bots'))[0].status !== 'Working' && prompts.length === 1);
    expect(replies.map(r => r.failed)).toEqual([true, true, false, false]);
    expect(replies[1]!.text).toContain('no component "Script"');
    const [page] = await call('GET', `/bots/${bot.id}/pages`);
    expect(page).toMatchObject({ name: 'visits', title: 'Customer visits' });
    expect(page.spec.elements.look.props.label).toBe('Look now');

    await expect(call('POST', `/bots/${bot.id}/logs/visits`, { values: { waited: '5' } })).rejects.toThrow('Customer email is needed');
    await expect(call('POST', `/bots/${bot.id}/logs/visits`, { values: { customer: 'a@b.c', waited: 'soon' } })).rejects.toThrow('is a number');
    await expect(call('POST', `/bots/${bot.id}/logs/other`, { values: { x: '1' } })).rejects.toThrow('No form saves');
    const saved = await call('POST', `/bots/${bot.id}/logs/visits`, { values: { customer: 'a@b.c', waited: '25', happy: 'no', extra: 'dropped' } });
    expect(saved).toMatchObject({ values: { customer: 'a@b.c', waited: '25', happy: 'no' }, woke: true });
    expect(saved.values.extra).toBeUndefined();
    // The form wakes it, and it reads the entry as data.
    await until(async () => prompts.length === 2);
    expect(prompts[1]).toContain('A new entry in your log "visits"');
    expect(instructions[0]).toContain('You can draw pages with bot_page');
    expect(instructions[1]).toContain('Your log "visits" (1 entries');
    expect(instructions[1]).toContain('"customer":"a@b.c"');
    expect(await call('GET', `/bots/${bot.id}/logs/visits`)).toHaveLength(1);
    await kernel.stop();
  });

  it('gives pages only to Bots', async () => {
    const seen: string[] = [];
    const { call, kernel } = await product(({ tools, emit }) => {
      seen.push(...Object.keys(tools));
      emit({ type: 'text', text: 'hi' });
    });
    const { id: repoId } = await call('POST', '/repos', { path: gitRepo() });
    await call('POST', '/sessions', { prompt: 'hello', repoId, runner: 'scripted' });
    await until(async () => seen.length > 0);
    expect(seen).not.toContain('pages');
    await kernel.stop();
  });
});
