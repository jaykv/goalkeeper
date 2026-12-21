import { join } from 'node:path';
import type { Spec } from '@json-render/core';
import type { Session } from '@goalkeeper/sdk';
import { HttpError, type ServerSetup } from '@goalkeeper/sdk/server';
import { fileToolServer, SessionsService } from '../sessions/api.ts';
import { StoreService } from '../store/api.ts';
import { checked, guide, patched, SCREEN_ID } from './catalog.ts';

export interface Panel {
  id: string;
  sessionId: string;
  name: string;
  spec: Spec;
  at: number;
}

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
];

const setup: ServerSetup = ctx => {
  const panels = ctx.use(StoreService).collection<Panel>('ui-panels');
  const sessions = ctx.use(SessionsService);

  function call(session: Session, tool: string, args: any): string {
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

  sessions.addTools(session => ({
    ui: { harmless: true, ...fileToolServer(join(ctx.dataDir, 'ui', session.id), { tools: TOOLS, call: (name, args) => call(session, name, args), maxCalls: 300 }) },
  }));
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
