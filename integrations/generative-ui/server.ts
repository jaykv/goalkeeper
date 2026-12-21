import { join } from 'node:path';
import type { Spec } from '@json-render/core';
import type { Session } from '@goalkeeper/sdk';
import { HttpError, type ServerSetup } from '@goalkeeper/sdk/server';
import { BranchHook, fileToolServer, partOf, SessionsService, TurnEventHook } from '../sessions/api.ts';
import { StoreService } from '../store/api.ts';
import { ACTION, applied, isJson, operationsIn, wholeIn, type Json, type Surface } from './a2ui.ts';
import { a2uiGuide } from './guide.ts';
import { PanelsService } from './api.ts';
import { checked, guide, patched, SCREEN_ID } from './catalog.ts';

export interface Panel {
  id: string;
  sessionId: string;
  name: string;
  spec: Spec;
  at: number;
}

/** A surface an agent described in A2UI, with what the person has typed into it. */
export interface Kept extends Surface {
  sessionId: string;
  at: number;
}
const keyOf = (sessionId: string, surfaceId: string) => `${sessionId}:${surfaceId}`;
const SURFACE = 'a2ui-surface';
/** A surface written into a reply instead of drawn with the tool. */
const FENCE = /```a2ui\s*\n([\s\S]*?)```/g;

const MAX_PANELS = 6;
/** What AG-UI clients know a panel by. */
const ACTIVITY = 'goalkeeper.panel';

const TOOLS = [
  {
    name: 'ui_show',
    description: `Draw a panel in the chat, or replace one. The spec is {"root": "<key>", "elements": {"<key>": {"type", "props", "children": ["<key>"]}}}. Components:\n${guide()}`,
    inputSchema: { type: 'object', properties: { panel: { type: 'string', description: 'A short name; reuse it to update' }, spec: { type: 'object' } }, required: ['panel', 'spec'] },
  },
  {
    name: 'ui_patch',
    description: 'Change part of a panel while you work, with JSON Patch operations on the spec, for example {"op":"replace","path":"/elements/bar/props/percent","value":60}. Call it as often as there is news.',
    inputSchema: { type: 'object', properties: { panel: { type: 'string' }, patches: { type: 'array', items: { type: 'object' } } }, required: ['panel', 'patches'] },
  },
  {
    name: 'render_a2ui',
    description: `Draw a screen in the chat that the person can use: a form, a set of choices, a small app. It appears as you write it. Call it again with the same surfaceId to change it: send only the components that change, or only data. Set close to take it away.\n${a2uiGuide()}`,
    inputSchema: {
      type: 'object',
      properties: {
        surfaceId: { type: 'string', description: 'A short name; reuse it to update' },
        components: { type: 'array', items: { type: 'object' } },
        data: { type: 'object', description: 'What components are bound to, such as {"form": {"name": ""}}' },
        close: { type: 'boolean' },
      },
      required: ['surfaceId'],
    },
  },
];

const setup: ServerSetup = ctx => {
  const panels = ctx.use(StoreService).collection<Panel>('ui-panels');
  const sessions = ctx.use(SessionsService);
  const surfaces = ctx.use(StoreService).collection<Kept>('ui-surfaces');
  const surfacesOf = (sessionId: string) => surfaces.all().filter(s => s.sessionId === sessionId);
  const whole = ({ id, components, data }: Surface) => ({
    a2ui_operations: [
      { version: 'v0.9', createSurface: { surfaceId: id, catalogId: 'https://a2ui.org/specification/v0_9/basic_catalog.json' } },
      { version: 'v0.9', updateComponents: { surfaceId: id, components: Object.values(components) } },
      { version: 'v0.9', updateDataModel: { surfaceId: id, path: '/', value: data } },
    ],
  });
  const tell = (sessionId: string, surface: Surface) => sessions.publish(sessionId, { type: 'activity', id: keyOf(sessionId, surface.id), activity: SURFACE, content: whole(surface) });

  /** Draws A2UI operations. Throws with what is wrong, and then nothing has changed. */
  function render(sessionId: string, operations: Json[]) {
    const before = surfacesOf(sessionId).map(({ id, ...rest }) => ({ ...rest, id: id.slice(sessionId.length + 1) }));
    const { surfaces: after, gone } = applied(before, operations);
    if (after.length > MAX_PANELS) throw new Error(`A session has at most ${MAX_PANELS} surfaces: take one away first`);
    for (const id of gone) {
      surfaces.delete(keyOf(sessionId, id));
      sessions.publish(sessionId, { type: 'activity', id: keyOf(sessionId, id), activity: SURFACE, content: { a2ui_operations: [{ version: 'v0.9', deleteSurface: { surfaceId: id } }] } });
    }
    for (const surface of after) {
      if (before.some(b => b.id === surface.id && b.components === surface.components && b.data === surface.data)) continue;
      surfaces.put({ sessionId, id: keyOf(sessionId, surface.id), components: surface.components, data: surface.data, at: Date.now() });
      tell(sessionId, surface);
    }
  }
  const asOperations = (args: any): Json[] => {
    const surfaceId = String(args.surfaceId ?? '').trim().slice(0, 40);
    if (!surfaceId) throw new Error('Name it with surfaceId');
    if (args.close) return [{ deleteSurface: { surfaceId } }];
    if (!Array.isArray(args.components) && !isJson(args.data)) throw new Error('Send components, data, or both');
    return [...(Array.isArray(args.components) ? [{ updateComponents: { surfaceId, components: args.components } }] : []), ...(isJson(args.data) ? [{ updateDataModel: { surfaceId, path: '/', value: args.data } }] : [])];
  };

  /** A surface shows as its components are written, before the call that draws it runs. Only watchers see that. */
  function preview(sessionId: string): () => void {
    const writing = new Map<string, { args: string; id?: string; count: number }>();
    return sessions.watch(sessionId, event => {
      if (event.type === 'open' && event.item.kind === 'call' && event.item.tool.endsWith('render_a2ui')) writing.set(event.item.id, { args: event.item.args, count: 0 });
      const over = event.type === 'close' ? event.id : event.type === 'kept' && event.event.type === 'step' ? event.event.id : undefined;
      const was = over && writing.get(over);
      if (was) {
        writing.delete(over);
        // What was really kept, which is nothing new when the call was refused.
        const kept = was.id && surfaces.get(keyOf(sessionId, was.id));
        if (was.id) kept ? tell(sessionId, { ...kept, id: was.id }) : sessions.publish(sessionId, { type: 'activity', id: keyOf(sessionId, was.id), activity: SURFACE, content: { a2ui_operations: [{ deleteSurface: { surfaceId: was.id } }] } });
      }
      const now = event.type === 'append' && event.field === 'args' ? writing.get(event.id) : undefined;
      if (!now || event.type !== 'append') return;
      now.args += event.text;
      const components = wholeIn(now.args, 'components');
      const id = partOf(now.args, 'surfaceId');
      if (!id || components.length === now.count) return;
      Object.assign(now, { id, count: components.length });
      const kept = surfaces.get(keyOf(sessionId, id));
      const all = { ...kept?.components, ...Object.fromEntries(components.filter(c => typeof c.id === 'string').map(c => [c.id, c])) };
      tell(sessionId, { id, components: all as Surface['components'], data: kept?.data ?? {} });
    });
  }

  ctx.provide(PanelsService, {
    draw(sessionId, id, type, content) {
      if (type === SURFACE) {
        const operations = operationsIn(content);
        // An agent elsewhere says it is still building it, or is trying again.
        if (operations.length) render(sessionId, operations);
        return true;
      }
      if (type !== ACTIVITY) return false;
      call(sessions.get(sessionId), 'ui_show', { panel: content.name ?? id, spec: content.spec });
      return true;
    },
  });
  ctx.before(TurnEventHook, payload => {
    const { event, session } = payload;
    if (event.type !== 'text' || !event.text.includes('```a2ui')) return payload;
    // Still being written: the surface's code is kept off the page until it can be drawn.
    if (!event.id) return { ...payload, event: { ...event, text: event.text.replace(/```a2ui[\s\S]*?(```|$)/g, '') } };
    const text = event.text.replace(FENCE, (all, body: string) => {
      try {
        const sent = JSON.parse(body);
        render(session.id, operationsIn(sent).length ? operationsIn(sent) : asOperations({ surfaceId: 'main', ...sent }));
        return '';
      } catch (error) {
        return `${all}\n(It could not be drawn: ${(error as Error).message.slice(0, 300)})`;
      }
    });
    return { ...payload, event: { ...event, text: text.trim() || 'It is drawn below.' } };
  });

  // What was drawn before that message; one changed since shows as it is now.
  ctx.after(BranchHook, ({ from, to, before }) => {
    for (const s of surfacesOf(from.id)) if (s.at < before) surfaces.put({ ...s, sessionId: to.id, id: keyOf(to.id, s.id.slice(from.id.length + 1)) });
    for (const p of panels.all()) if (p.sessionId === from.id && p.at < before) panels.put({ ...p, sessionId: to.id, id: `${to.id}:${p.name}` });
  });

  function call(session: Session, tool: string, args: any): string {
    if (tool === 'render_a2ui') return render(session.id, asOperations(args)), args.close ? 'Taken away.' : 'Shown. What the person presses comes to you as their next message.';
    const name = String(args.panel ?? '').trim().slice(0, 40);
    if (!name) throw new Error('Name the panel');
    const id = `${session.id}:${name}`;
    const existing = panels.get(id);
    if (tool === 'ui_patch') {
      if (!existing) throw new Error(`There is no panel "${name}"; show it first`);
      if (!Array.isArray(args.patches) || args.patches.length > 100) throw new Error('patches is a list of up to 100 operations');
      panels.put({ ...existing, spec: patched(existing.spec, args.patches), at: Date.now() });
      sessions.publish(session.id, { type: 'activity-patch', id, activity: ACTIVITY, patch: args.patches.map((p: { path: string }) => ({ ...p, path: `/spec${p.path}` })) });
      return 'Updated.';
    }
    if (!existing && panels.all().filter(p => p.sessionId === session.id).length >= MAX_PANELS) throw new Error(`A session has at most ${MAX_PANELS} panels`);
    const spec = checked(args.spec);
    panels.put({ id, sessionId: session.id, name, spec, at: Date.now() });
    sessions.publish(session.id, { type: 'activity', id, activity: ACTIVITY, content: { name, spec } });
    return 'Shown to the person.';
  }

  sessions.addTools(session => {
    const stop = preview(session.id);
    const server = fileToolServer(join(ctx.dataDir, 'ui', session.id), { tools: TOOLS, call: (name, args) => call(session, name, args), maxCalls: 300 });
    return { ui: { ...server, harmless: true, close: async () => (stop(), server.close?.()) } };
  });
  sessions.addOpening(id => surfacesOf(id).map(s => ({ type: 'activity', id: s.id, activity: SURFACE, content: whole({ ...s, id: s.id.slice(id.length + 1) }) })));
  ctx.route('GET', '/sessions/:id/surfaces', ({ params }) => surfacesOf(params.id!).map(s => ({ ...s, id: s.id.slice(params.id!.length + 1) })));
  ctx.route('POST', '/sessions/:id/surfaces/:surface', ({ params, body }) => {
    const { id, surface: surfaceId } = params as { id: string; surface: string };
    const surface = surfaces.get(keyOf(id, surfaceId));
    const from = surface?.components[String(body.component)];
    if (!surface || from?.component !== 'Button' || typeof body.name !== 'string') throw new HttpError(404, 'That button is no longer there');
    if (JSON.stringify(body).length > 100_000) throw new HttpError(413, 'That is too much to send');
    // What they typed stays in it.
    surfaces.put({ ...surface, data: body.data ?? surface.data, at: Date.now() });
    sessions.follow(id, `${ACTION}${JSON.stringify({ name: body.name, surfaceId, sourceComponentId: from.id, context: isJson(body.context) ? body.context : {} }, null, 2)}`);
  });
  sessions.addOpening(id => panels.all().filter(p => p.sessionId === id).map(p => ({ type: 'activity', id: p.id, activity: ACTIVITY, content: { name: p.name, spec: p.spec } })));
  ctx.route('GET', '/sessions/:id/panels', ({ params }) => panels.all().filter(p => p.sessionId === params.id));

  // Screens: whole pages an integration declares in its manifest, written as specs rather than code,
  // so one written for you (by Keeper, say) can add its own without a rebuild.
  const declared = () =>
    ctx.app
      .integrations()
      .filter(i => i.active)
      .flatMap(i => (i.screens ?? []).filter(s => SCREEN_ID.test(String(s?.id))).map(s => ({ integration: i.id, from: i.name, id: s.id, label: String(s.label || s.id).slice(0, 60) })));
  ctx.route('GET', '/screens', declared);
  ctx.route('GET', '/screens/:integration/:screen', async ({ params }) => {
    const screen = declared().find(s => s.integration === params.integration && s.id === params.screen);
    if (!screen) throw new HttpError(404, 'No such screen, or its integration is off');
    let spec: unknown;
    try {
      spec = await ctx.app.request('GET', `/${screen.integration}/screens/${screen.id}`);
    } catch (error) {
      throw new HttpError(502, `${screen.from} could not draw it: ${(error as Error).message}`);
    }
    try {
      return { ...screen, spec: checked(spec) };
    } catch (error) {
      throw new HttpError(502, `${screen.from} drew something this app cannot show: ${(error as Error).message}`);
    }
  });
};
export default setup;
