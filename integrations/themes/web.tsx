import { Button, Card, field, Labeled, Page, Problem } from '@goalkeeper/sdk/ui';
import { api, defineWebIntegration, useApi, useSend, useSlots } from '@goalkeeper/sdk/web';
import { DEFAULT_LAYOUT, keepLayoutsWith, setLayout, type Layout } from '@goalkeeper/sdk/layout';
import { Palette } from 'lucide-react';
import { useTheme } from '@mastra/playground-ui/components/ThemeProvider';
import { useEffect, useRef, useState } from 'react';
import { css, FONTS, TOKENS } from './look.ts';
import type { Theme } from './theme.ts';

interface Themes {
  /** Light, dark or as the system is, kept with the universe; unset until first chosen. */
  mode?: 'light' | 'dark' | 'system';
  active: Theme;
  all: (Theme & { builtin: boolean })[];
}

/** `?safe` in the address draws the standard look, however badly a theme was set up. */
const safeMode = () => new URLSearchParams(location.search).has('safe');

function Apply() {
  const themes = useApi<Themes>('/themes', { interval: 5000 });
  const active = themes.data?.active;
  useEffect(() => {
    if (!active || safeMode()) return;
    const style = document.createElement('style');
    style.dataset.theme = active.id;
    style.textContent = css(active);
    document.head.append(style);
    setLayout(active.layout as Layout);
    return () => (style.remove(), setLayout(DEFAULT_LAYOUT));
  }, [JSON.stringify(active)]);
  // A page arranged in place is kept in the theme in use; arranging a built-in one makes it yours.
  const own = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!themes.data || safeMode()) return;
    const current = themes.data.all.find(t => t.id === themes.data!.active.id) ?? { ...themes.data.active, builtin: true };
    if (!current.builtin) own.current = current.id;
    keepLayoutsWith(async layout => {
      const saved = await api<Theme>('/themes', 'POST', {
        ...current,
        builtin: undefined,
        id: own.current,
        name: own.current ? current.name : `My ${current.name.toLowerCase()}`,
        layout,
      });
      own.current = saved.id;
      void themes.refetch();
    });
    return () => keepLayoutsWith(undefined);
  }, [JSON.stringify(themes.data?.active)]);
  return null;
}

/**
 * Light or dark follows the universe: a choice made here is saved with it, and one that arrives with
 * a universe (or from another browser) is taken up here.
 */
function Mode() {
  const saved = useApi<Themes>('/themes', { interval: 5000 }).data?.mode;
  const { theme, setTheme } = useTheme();
  const save = useSend<string>(mode => ['/themes/mode', 'POST', { mode }]);
  const seen = useRef({ saved, theme });
  useEffect(() => {
    const before = seen.current;
    seen.current = { saved, theme };
    if (saved && saved !== before.saved && saved !== theme) setTheme(saved);
    else if (theme !== before.theme && theme !== saved) save.mutate(theme);
  }, [saved, theme]);
  return null;
}

/** Tick to show, and move up to put first. */
function Area({ area, label, items, layout, onChange }: { area: 'rail' | 'tabs'; label: string; items: { id: string; label: string }[]; layout: Layout; onChange: (l: Layout) => void }) {
  const order = layout.order[area] ?? [];
  const sorted = [...items].sort((a, b) => (order.indexOf(a.id) + 1 || 999) - (order.indexOf(b.id) + 1 || 999));
  const hidden = layout.hidden[area] ?? [];
  return (
    <details className="text-sm">
      <summary className="cursor-pointer">{label}</summary>
      {sorted.map((item, i) => (
        <div key={item.id} className="flex items-center gap-2 text-xs">
          <label className="flex flex-1 items-center gap-2">
            <input
              type="checkbox"
              checked={!hidden.includes(item.id)}
              onChange={e => onChange({ ...layout, hidden: { ...layout.hidden, [area]: e.target.checked ? hidden.filter(h => h !== item.id) : [...hidden, item.id] } })}
            />
            {item.label}
          </label>
          {i > 0 && (
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Move ${item.label} up`}
              onClick={() => {
                const next = sorted.map(s => s.id);
                [next[i - 1], next[i]] = [next[i]!, next[i - 1]!];
                onChange({ ...layout, order: { ...layout.order, [area]: next } });
              }}
            >
              ↑
            </Button>
          )}
        </div>
      ))}
    </details>
  );
}

function Editor({ start }: { start: Theme & { builtin: boolean } }) {
  const [theme, setTheme] = useState<Theme>({ ...start, name: start.builtin ? `My ${start.name.toLowerCase()}` : start.name });
  const [text, setText] = useState('');
  const [wrong, setWrong] = useState<Error>();
  const { rail, sessionTabs } = useSlots();
  const save = useSend<void>(() => ['/themes', 'POST', { ...theme, id: start.builtin ? undefined : start.id }]);
  const set = (patch: Partial<Theme>) => setTheme({ ...theme, ...patch });
  const layout = theme.layout as Layout;
  const place = (patch: Partial<Layout>) => set({ layout: { ...layout, ...patch } });
  const choice = <K extends 'rail' | 'panel' | 'helper'>(key: K, label: string, options: Layout[K][]) => (
    <Labeled label={label}>
      <select className={field} value={layout[key]} onChange={e => place({ [key]: e.target.value })}>
        {options.map(o => (
          <option key={o}>{o}</option>
        ))}
      </select>
    </Labeled>
  );
  const slide = (key: 'corners' | 'density' | 'width', label: string, min: number, max: number, step: number) => (
    <Labeled label={`${label}: ${theme[key]}`}>
      <input className="w-full" type="range" min={min} max={max} step={step} value={theme[key]} onChange={e => set({ [key]: Number(e.target.value) })} />
    </Labeled>
  );
  return (
    <Card className="space-y-3">
      <Labeled label="Name">
        <input className={field} value={theme.name} onChange={e => set({ name: e.target.value })} data-testid="theme-name" />
      </Labeled>
      {(['light', 'dark'] as const).map(mode => (
        <details key={mode} className="text-sm">
          <summary className="cursor-pointer">Colours, {mode}</summary>
          {TOKENS.map(token => (
            <label key={token} className="flex items-center gap-2 text-xs">
              <span className="w-32">{token}</span>
              <input
                className={`${field} flex-1`}
                value={theme[mode][token] ?? ''}
                placeholder="as standard"
                onChange={e => {
                  const next = { ...theme[mode], [token]: e.target.value };
                  if (!e.target.value) delete next[token];
                  set({ [mode]: next });
                }}
              />
              <span className="size-5 shrink-0 rounded border border-border" style={{ background: theme[mode][token] }} />
            </label>
          ))}
        </details>
      ))}
      <Labeled label="Type">
        <select className={field} value={theme.font} onChange={e => set({ font: e.target.value as Theme['font'] })}>
          {Object.keys(FONTS).map(f => (
            <option key={f}>{f}</option>
          ))}
        </select>
      </Labeled>
      {slide('corners', 'Corners', 0, 2, 0.25)}
      {slide('density', 'Spacing', 0.75, 1.3, 0.05)}
      {slide('width', 'Page width', 30, 120, 2)}
      <div className="grid gap-2 sm:grid-cols-3">
        {choice('rail', 'Icon rail', ['left', 'right', 'top', 'bottom'])}
        {choice('panel', 'List column', ['left', 'right', 'hidden'])}
        {choice('helper', 'Helper', ['right', 'left', 'hidden'])}
      </div>
      <Labeled label={`List column width: ${layout.panelWidth}`}>
        <input className="w-full" type="range" min={180} max={480} step={8} value={layout.panelWidth} onChange={e => place({ panelWidth: Number(e.target.value) })} />
      </Labeled>
      <Labeled label="Open first">
        <select className={field} value={layout.start} onChange={e => place({ start: e.target.value })}>
          {rail.map(item => (
            <option key={item.id} value={item.to}>
              {item.label}
            </option>
          ))}
        </select>
      </Labeled>
      <Area area="rail" label="Icons in the rail" items={rail} layout={layout} onChange={l => set({ layout: l })} />
      <Area area="tabs" label="Tools beside a session" items={sessionTabs} layout={layout} onChange={l => set({ layout: l })} />
      <Problem error={save.error ?? wrong} />
      <div className="flex gap-2">
        <Button size="sm" variant="primary" data-testid="theme-save" onClick={() => save.mutate()}>
          Save and use
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void navigator.clipboard.writeText(JSON.stringify(theme))}>
          Copy as text
        </Button>
      </div>
      <Labeled label="Or paste a theme">
        <textarea className={`${field} font-mono text-xs`} rows={2} value={text} onChange={e => setText(e.target.value)} />
      </Labeled>
      {text && (
        <Button
          size="sm"
          onClick={async () => {
            try {
              // The schema loads only when someone pastes a theme.
              const { themeSchema } = await import('./theme.ts');
              setTheme({ id: theme.id, ...themeSchema.parse(JSON.parse(text)) });
              setText('');
              setWrong(undefined);
            } catch {
              setWrong(new Error('That is not a theme'));
            }
          }}
        >
          Read it in
        </Button>
      )}
    </Card>
  );
}

function Themes() {
  const themes = useApi<Themes>('/themes');
  const use = useSend<string>(id => [`/themes/${id}/use`]);
  const remove = useSend<string>(id => [`/themes/${id}`, 'DELETE']);
  const active = themes.data?.all.find(t => t.id === themes.data!.active.id);
  return (
    <Page title="Themes and layouts">
      <div className="mx-auto max-w-2xl space-y-3">
        <p className="text-sm text-muted-foreground">If a layout leaves you stuck, add ?safe to the address for the standard one.</p>
        <div className="flex flex-wrap gap-2">
          {themes.data?.all.map(t => (
            <span key={t.id} className="flex items-center">
              <Button size="sm" variant={t.id === themes.data!.active.id ? 'primary' : 'default'} onClick={() => use.mutate(t.id)}>
                {t.name}
              </Button>
              {!t.builtin && (
                <Button size="sm" variant="ghost" aria-label={`Delete ${t.name}`} onClick={() => confirm(`Delete ${t.name}?`) && remove.mutate(t.id)}>
                  ×
                </Button>
              )}
            </span>
          ))}
        </div>
        {active && <Editor key={active.id} start={active} />}
      </div>
    </Page>
  );
}

export default defineWebIntegration({
  rail: [{ id: 'themes', label: 'Themes and layouts', icon: Palette, to: '/themes', order: 8, placement: 'bottom' }],
  routes: [{ path: '/themes', element: <Themes /> }],
  overlays: [
    { id: 'themes', Component: Apply },
    { id: 'themes-mode', Component: Mode },
  ],
});
