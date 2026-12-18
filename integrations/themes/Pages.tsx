import { Button, Card, field, Labeled, Page, Problem, AskFirst, Segmented, say } from '@goalkeeper/sdk/ui';
import { api, useApi, useSend, useSlots } from '@goalkeeper/sdk/web';
import { DEFAULT_LAYOUT, keepLayoutsWith, setLayout, type Layout } from '@goalkeeper/sdk/layout';
import { Palette } from 'lucide-react';
import { useTheme } from '@mastra/playground-ui/components/ThemeProvider';
import { useEffect, useRef, useState } from 'react';
import { css, FONTS, TOKENS } from './look.ts';
import type { Theme } from './theme.ts';
import type { Themes as ThemesData } from './web.tsx';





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
    <Segmented label={label} value={layout[key] as string} options={options.map(o => ({ value: o as string, label: o[0]!.toUpperCase() + o.slice(1) }))} onChange={v => place({ [key]: v })} />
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
      <Segmented
        label="Type"
        value={theme.font}
        // Each name in its own type, so the choice shows what it looks like.
        options={(Object.keys(FONTS) as Theme['font'][]).map(f => ({ value: f, label: f === 'default' ? 'Standard' : f[0]!.toUpperCase() + f.slice(1), style: FONTS[f] ? { fontFamily: FONTS[f] } : undefined }))}
        onChange={font => set({ font })}
      />
      {slide('corners', 'Corners', 0, 2, 0.25)}
      {slide('density', 'Spacing', 0.75, 1.3, 0.05)}
      {slide('width', 'Page width', 30, 120, 2)}
      <div className="grid gap-3 sm:grid-cols-[4fr_3fr_3fr]">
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
        <Button size="sm" variant="primary" data-testid="theme-save" onClick={() => void save.mutateAsync().then(() => say(`Saved “${theme.name}”, and in use`), () => undefined)}>
          Save and use
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void navigator.clipboard.writeText(JSON.stringify(theme)).then(() => say('Copied. Paste it below on another machine to use it there'))}>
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

export function Themes() {
  const themes = useApi<ThemesData>('/themes');
  const use = useSend<string>(id => [`/themes/${id}/use`]);
  const remove = useSend<string>(id => [`/themes/${id}`, 'DELETE']);
  const active = themes.data?.all.find(t => t.id === themes.data!.active.id);
  return (
    <Page width="2xl" title="Themes and layouts">
      <div className="mx-auto max-w-2xl space-y-3">
        <p className="text-sm text-muted-foreground">Pick a look to start from, then change anything below. Saving uses it right away.</p>
        <div className="flex flex-wrap gap-2">
          {themes.data?.all.map(t => (
            <span key={t.id} className="flex items-center">
              <Button size="sm" variant={t.id === themes.data!.active.id ? 'primary' : 'default'} onClick={() => use.mutate(t.id)}>
                {t.name}
              </Button>
              {!t.builtin && (
                <AskFirst size="sm" variant="ghost" aria-label={`Delete ${t.name}`} ask={`Delete ${t.name}?`} yes="Delete" onYes={() => remove.mutate(t.id)}>
                  ×
                </AskFirst>
              )}
            </span>
          ))}
        </div>
        {active && <Editor key={active.id} start={active} />}
        <p className="pt-2 text-xs text-muted-foreground">If a layout ever leaves you stuck, add ?safe to the address to get the standard one back.</p>
      </div>
    </Page>
  );
}
