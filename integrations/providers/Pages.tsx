import { Button, Card, field, Labeled, Problem, AskFirst, Segmented } from '@goalkeeper/sdk/ui';
import { useApi, useSend } from '@goalkeeper/sdk/web';
import { useState } from 'react';
import type { PublicProvider } from './api.ts';

const list = (text: string) => text.split(/[\s,]+/).filter(Boolean);

/** `model: input / output / cached`, USD per million tokens, one model a line. */
export const parsePrices = (text: string) =>
  Object.fromEntries(
    text
      .split('\n')
      .filter(l => l.includes(':'))
      .map(l => {
        const [input, output, cached] = l.slice(l.indexOf(':') + 1).split('/').map(n => n.trim());
        return [l.slice(0, l.indexOf(':')).trim(), { inputPrice: input || undefined, outputPrice: output || undefined, cachedPrice: cached || undefined }];
      }),
  );

const showPrices = (p: PublicProvider) =>
  Object.entries(p.facts ?? {})
    .filter(([, f]) => f.inputPrice !== undefined || f.outputPrice !== undefined)
    .map(([m, f]) => `${m}: ${f.inputPrice ?? ''} / ${f.outputPrice ?? ''}${f.cachedPrice !== undefined ? ` / ${f.cachedPrice}` : ''}`)
    .join('\n');

/** `Name: value`, one a line. */
const parseHeaders = (text: string) =>
  Object.fromEntries(
    text
      .split('\n')
      .filter(l => l.includes(':'))
      .map(l => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()]),
  );

function Row({ provider, onEdit }: { provider: PublicProvider; onEdit: () => void }) {
  const remove = useSend<void>(() => [`/providers/${provider.id}`, 'DELETE']);
  const message = useSend<void, { reply: string }>(() => [`/providers/${provider.id}/message`, 'POST', { model: provider.models[0] }]);
  return (
    <Card className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-sm font-medium">{provider.id}</p>
        <div className="flex gap-1">
          <Button size="sm" variant="ghost" disabled={message.isPending} onClick={() => message.mutate(undefined)}>Send test message</Button>
          <Button size="sm" variant="ghost" onClick={onEdit}>Edit</Button>
          <AskFirst size="sm" variant="ghost" ask={`Remove ${provider.id}?`} yes="Remove" onYes={() => remove.mutate(undefined)}>Remove</AskFirst>
        </div>
      </div>
      <p className="truncate text-xs text-muted-foreground">
        {provider.baseUrl} · {provider.models.join(', ')} · {provider.hasKey ? 'key saved' : 'no key'}
        {provider.check?.ok === false && ' · check failed'}
        {Object.values(provider.facts ?? {}).some(f => f.inputPrice !== undefined) && ' · prices set'}
      </p>
      {provider.check?.error && <p className="text-xs text-muted-foreground">{provider.check.error}</p>}
      {message.data && <p className="text-xs">It answered: {message.data.reply || '(nothing)'}</p>}
      <Problem error={message.error} />
    </Card>
  );
}

const EMPTY = { name: '', baseUrl: '', apiKey: '', auth: 'bearer', headers: '', models: '', prices: '' };

export function Models() {
  const providers = useApi<PublicProvider[]>('/providers');
  const runners = useApi<{ id: string; label: string; unavailable: string | null; models?: { id: string; label: string }[] }[]>('/runners', { interval: false });
  const [form, setForm] = useState(EMPTY);
  const set = (key: keyof typeof EMPTY) => (e: { target: { value: string } }) => setForm(f => ({ ...f, [key]: e.target.value }));
  const body = () => ({
    name: form.name,
    baseUrl: form.baseUrl,
    auth: form.auth,
    apiKey: form.apiKey || undefined,
    // Left empty, saved headers are kept.
    headers: form.headers.trim() ? parseHeaders(form.headers) : undefined,
  });
  const test = useSend<void, { models: string[] }>(() => ['/providers/test', 'POST', body()]);
  const prices = () => {
    const given = parsePrices(form.prices);
    const models = list(form.models);
    // Prices for a model no longer listed are dropped, not refused.
    return Object.fromEntries(Object.entries(given).filter(([m]) => models.includes(m)));
  };
  const save = useSend<boolean>(force => ['/providers', 'POST', { ...body(), models: list(form.models), facts: prices(), force }]);
  const submit = (force: boolean) => save.mutate(force, { onSuccess: () => (setForm(EMPTY), test.reset()) });
  return (
    <div className="space-y-3">
      {(runners.data?.length ?? 0) > 0 && (
        <section className="space-y-1.5" aria-label="Agents you can use now">
          <h2 className="text-sm font-medium">What agents can run on now</h2>
          <ul className="divide-y divide-border rounded-lg border border-border bg-card text-sm">
            {runners.data!.map(r => (
              <li key={r.id} className="flex items-baseline gap-3 px-3 py-2">
                <i className={`size-2 shrink-0 self-center rounded-full ${r.unavailable ? 'bg-muted-foreground/40' : 'bg-emerald-500'}`} aria-hidden />
                <span className="font-medium">{r.label}</span>
                <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                  {r.unavailable ? `Not ready: ${r.unavailable}` : r.models?.length ? r.models.map(m => m.label).join(', ') : 'Ready'}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <h2 className="pt-2 text-sm font-medium">Add your own endpoint</h2>
      <p className="text-sm text-muted-foreground">
        Any endpoint with an OpenAI-compatible API: a gateway, or your own model server. The Mastra agent can use these. Claude Code uses your
        Claude sign-in instead.
      </p>
      {providers.data?.map(p => (
        <Row
          key={p.id}
          provider={p}
          onEdit={() => (save.reset(), setForm({ ...EMPTY, name: p.id, baseUrl: p.baseUrl, auth: p.auth, models: p.models.join(', '), prices: showPrices(p) }))}
        />
      ))}
      <Card className="space-y-2">
        <Labeled label="Name"><input className={field} value={form.name} onChange={set('name')} placeholder="my-llm" data-testid="provider-name" /></Labeled>
        <Labeled label="Base URL"><input className={field} value={form.baseUrl} onChange={set('baseUrl')} placeholder="https://api.example.com/v1" data-testid="provider-url" /></Labeled>
        <Labeled label="API key (leave empty to keep a saved one)"><input className={field} type="password" autoComplete="off" value={form.apiKey} onChange={set('apiKey')} /></Labeled>
        <Segmented
          label="Send the key as"
          value={form.auth}
          options={[
            { value: 'bearer', label: <code className="text-xs">Authorization: Bearer</code> },
            { value: 'x-api-key', label: <code className="text-xs">x-api-key</code> },
          ]}
          onChange={auth => setForm(f => ({ ...f, auth }))}
        />
        <Labeled label="Extra headers, one Name: value a line (optional)"><textarea className={field} rows={2} value={form.headers} onChange={set('headers')} /></Labeled>
        <Labeled label="Model ids"><input className={field} value={form.models} onChange={set('models')} placeholder="qwen3-coder, llama-4" data-testid="provider-models" /></Labeled>
        <Labeled label="Prices, so Spend can count them: model: input / output / cached, USD per million tokens, one a line (optional)">
          <textarea className={field} rows={2} value={form.prices} onChange={set('prices')} placeholder="qwen3-coder: 0.4 / 1.6" data-testid="provider-prices" />
        </Labeled>
        {test.data && (
          <div className="flex flex-wrap gap-1">
            {test.data.models.slice(0, 60).map(m => (
              <Button key={m} size="sm" variant="ghost" onClick={() => setForm(f => ({ ...f, models: [...new Set([...list(f.models), m])].join(', ') }))}>+ {m}</Button>
            ))}
            {!test.data.models.length && <p className="text-xs text-muted-foreground">It answered, and lists no models.</p>}
          </div>
        )}
        <Problem error={test.error ?? save.error} />
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={test.isPending} onClick={() => test.mutate(undefined)}>Test</Button>
          <Button size="sm" variant="primary" disabled={save.isPending} onClick={() => submit(false)}>Test &amp; save</Button>
          {save.error && <Button size="sm" variant="ghost" onClick={() => submit(true)}>Save anyway</Button>}
        </div>
      </Card>
    </div>
  );
}
