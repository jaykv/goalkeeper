import { randomUUID } from 'node:crypto';
import { HttpError, type ServerSetup } from '@goalkeeper/sdk/server';
import { StoreService } from '../store/api.ts';
import { PRESETS, themeSchema, type Theme } from './theme.ts';
import { ThemesService } from './api.ts';

const MODES = ['light', 'dark', 'system'] as const;
type Mode = (typeof MODES)[number];

const setup: ServerSetup = ctx => {
  const store = ctx.use(StoreService);
  const themes = store.collection<Theme>('themes');
  const chosen = store.collection<{ id: string; themeId?: string; mode?: Mode; name?: string }>('theme-active');
  // Light or dark lives with the universe too, so that it travels with the rest of your look.
  const mode = () => chosen.get('mode')?.mode;
  const all = () => [...PRESETS, ...themes.all()];
  const active = () => all().find(t => t.id === chosen.get('active')?.themeId) ?? PRESETS[0]!;
  const get = (id: string) => {
    const found = all().find(t => t.id === id);
    if (!found) throw new HttpError(404, 'No such theme');
    return found;
  };
  const checked = (body: unknown) => {
    const result = themeSchema.safeParse(body);
    if (!result.success) throw new HttpError(400, result.error.issues.map(i => `${i.path.join('.')} ${i.message}`).join('; '));
    return result.data;
  };

  // Checked again on the way out: a theme may have arrived inside a universe.
  const safe = (theme: Theme) => ({ id: theme.id, ...(themeSchema.safeParse(theme).data ?? PRESETS[0]!) });
  ctx.route('GET', '/themes', () => ({ mode: mode(), active: safe(active()), all: all().map(t => ({ ...safe(t), builtin: PRESETS.some(p => p.id === t.id) })) }));
  const save = (body: unknown, id?: string) => {
    // A built-in one is never overwritten: changing it makes your own.
    const own = id && themes.get(id);
    const saved = themes.put({ id: own ? own.id : randomUUID().slice(0, 8), ...checked(body) });
    chosen.put({ id: 'active', themeId: saved.id });
    return saved;
  };
  ctx.provide(ThemesService, { active: () => ({ ...safe(active()), builtin: PRESETS.some(p => p.id === active().id) }), save });
  ctx.route('POST', '/themes', ({ body }) => save(body, body.id));
  ctx.route('POST', '/themes/:id/use', ({ params }) => void chosen.put({ id: 'active', themeId: get(params.id!).id }));
  ctx.route('POST', '/themes/mode', ({ body }) => {
    if (!MODES.includes(body.mode)) throw new HttpError(400, `mode: ${MODES.join(', ')}`);
    chosen.put({ id: 'mode', name: 'Light or dark', mode: body.mode });
  });
  ctx.route('DELETE', '/themes/:id', ({ params }) => themes.delete(params.id!));
};
export default setup;
