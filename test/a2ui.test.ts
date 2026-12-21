/** Screens agents describe in A2UI: read wrongly, a form would send the agent something the person never typed. */
import { describe, expect, it } from 'vitest';
import { applied, failing, operationsIn, pressed, valueOf, wholeIn, written, type Surface } from '../integrations/generative-ui/a2ui.ts';
import { gitRepo, product, useTool } from './helpers.ts';

const form = [
  { id: 'root', component: 'Column', children: ['name', 'rows', 'send'] },
  { id: 'name', component: 'TextField', label: 'Name', value: { path: '/form/name' } },
  { id: 'rows', component: 'List', children: { componentId: 'row', path: '/items' } },
  { id: 'row', component: 'Text', text: { path: 'title' } },
  { id: 'send', component: 'Button', child: 'word', checks: [{ condition: { call: 'required', args: { value: { path: '/form/name' } } }, message: 'Say who' }], action: { event: { name: 'send', context: { who: { path: '/form/name' } } } } },
  { id: 'word', component: 'Text', text: 'Send' },
];
const draw = (components: object[], data: unknown = {}) => applied([], [{ version: 'v0.9', updateComponents: { surfaceId: 's', components } }, { version: 'v0.9', updateDataModel: { surfaceId: 's', value: data } }]).surfaces[0]!;

describe('a surface', () => {
  it('is built and changed by operations, and refuses what it does not know', () => {
    const s = draw(form, { form: { name: '' }, items: [{ title: 'a/b' }] });
    const changed = applied([s], [{ updateDataModel: { surfaceId: 's', path: '/items/0/title', value: 'c' } }, { updateComponents: { surfaceId: 's', components: [{ id: 'word', component: 'Text', text: 'Go' }] } }]).surfaces[0]!;
    expect(changed.data).toEqual({ form: { name: '' }, items: [{ title: 'c' }] });
    expect(changed.components.word!.text).toBe('Go');
    expect(Object.keys(changed.components)).toHaveLength(6);
    expect(applied([s], [{ deleteSurface: { surfaceId: 's' } }])).toMatchObject({ surfaces: [], gone: ['s'] });
    for (const [bad, why] of [
      [[{ id: 'a', component: 'Text', text: 'x' }], '"root"'],
      [[{ id: 'root', component: 'Script' }], 'no component "Script"'],
      [[{ id: 'root', component: 'Card', child: 'gone' }], 'id "gone"'],
      [[{ id: 'root', component: 'Card', child: 'root' }], 'contains itself'],
      [[{ id: 'root', component: 'Text' }], 'needs "text"'],
    ] as const)
      expect(() => draw([...bad])).toThrow(why);
    // Half written is not wrong yet.
    expect(applied([], [{ updateComponents: { surfaceId: 's', components: form.slice(0, 1) } }], true)).toMatchObject({ unfinished: true, surfaces: [{ id: 's' }] });
    expect(written({}, '/__proto__/x', 1)).toEqual({});
    expect(operationsIn({ a2ui_operations: [{ deleteSurface: {} }] })).toHaveLength(1);
    expect(wholeIn('{"surfaceId":"s","components":[{"id":"root","text":"}]"},{"id":"b', 'components')).toEqual([{ id: 'root', text: '}]' }]);
  });

  it('works out values in both versions of the format', () => {
    const scope = { data: { n: 3, who: { name: 'Ada' }, items: [{ title: 'one' }] }, base: '/items/0' };
    expect(valueOf({ path: 'title' }, scope)).toBe('one');
    expect(valueOf({ '@path': '/who/name' }, scope)).toBe('Ada');
    expect(valueOf({ literalString: 'x' }, scope)).toBe('x');
    expect(valueOf({ '@call': 'formatString', args: { value: 'Hi ${/who/name}, \\${n} ${title}' } }, scope)).toBe('Hi Ada, ${n} one');
    expect(valueOf({ call: 'pluralize', args: { value: { path: '/n' }, one: 'day', other: 'days' } }, scope)).toBe('days');
    expect(valueOf({ call: 'formatDate', args: { value: '2026-01-16T14:30:00', format: 'yyyy-MM-dd HH:mm' } }, scope)).toBe('2026-01-16 14:30');
    expect(valueOf({ call: 'constructor', args: {} }, scope)).toBeUndefined();
    const s = draw(form, { form: { name: '' }, items: [] });
    const send = s.components.send!;
    expect(failing(send, { data: s.data, base: '' })).toEqual(['Say who']);
    const typed = { data: written(s.data, '/form/name', 'Ada'), base: '' };
    expect(failing(send, typed)).toEqual([]);
    expect(pressed(send, typed)).toEqual({ event: 'send', context: { who: 'Ada' } });
    expect(pressed({ action: { functionCall: { call: 'openUrl', args: { url: 'javascript:alert(1)' } } } }, typed)).toBeUndefined();
  });

  it('is drawn by a tool or in a reply, and a press comes back as a message', async () => {
    const heard: string[] = [];
    const replies: { text: string; failed: boolean }[] = [];
    const p = await product(async ({ tools, prompt, emit }) => {
      heard.push(prompt);
      if (heard.length > 1) return;
      replies.push(await useTool(tools.ui!, 'render_a2ui', { surfaceId: 'ask', components: [{ id: 'root', component: 'Row', children: ['x'] }] }));
      replies.push(await useTool(tools.ui!, 'render_a2ui', { surfaceId: 'ask', components: form, data: { form: { name: '' }, items: [] } }));
      emit({ type: 'text', text: 'Here:\n```a2ui\n[{"updateComponents":{"surfaceId":"note","components":[{"id":"root","component":"Text","text":"Hi"}]}}]\n```' });
    });
    await p.kernel.setEnabled('generative-ui', true);
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    const { id } = await p.call('POST', '/sessions', { prompt: 'Ask me', repoId });
    const sessions = (p.kernel as any).services.get('sessions');
    await sessions.settled(id);
    expect(replies).toMatchObject([{ failed: true, text: expect.stringContaining('"x"') }, { failed: false }]);
    const surfaces: Surface[] = await p.call('GET', `/sessions/${id}/surfaces`);
    expect(surfaces.map(s => s.id)).toEqual(['ask', 'note']);
    expect(sessions.events(id).findLast((e: { type: string }) => e.type === 'text').text).toBe('Here:');
    await expect(p.call('POST', `/sessions/${id}/surfaces/ask`, { component: 'name', name: 'send' })).rejects.toThrow('no longer');
    await p.call('POST', `/sessions/${id}/surfaces/ask`, { component: 'send', name: 'send', context: { who: 'Ada' }, data: { form: { name: 'Ada' } } });
    await sessions.settled(id);
    expect(heard[1]).toMatch(/^A2UI user action:\n[^]*"who": "Ada"/);
    await p.kernel.stop();
  });
});
