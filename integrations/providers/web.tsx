import { Button, Card, field, Labeled, Problem } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi, useSend } from '@goalkeeper/sdk/web';
import { useState } from 'react';
import type { PublicProvider } from './api.ts';

const list = (text: string) => text.split(/[\s,]+/).filter(Boolean);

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
          <Button size="sm" variant="ghost" onClick={() => confirm(`Remove ${provider.id}?`) && remove.mutate(undefined)}>Remove</Button>
        </div>
      </div>
      <p className="truncate text-xs text-muted-foreground">
        {provider.baseUrl} · {provider.models.join(', ')} · {provider.hasKey ? 'key saved' : 'no key'}
        {provider.check?.ok === false && ' · check failed'}
      </p>
      {provider.check?.error && <p className="text-xs text-muted-foreground">{provider.check.error}</p>}
      {message.data && <p className="text-xs">It answered: {message.data.reply || '(nothing)'}</p>}
      <Problem error={message.error} />
    </Card>
  );
}

const EMPTY = { name: '', baseUrl: '', apiKey: '', auth: 'bearer', headers: '', models: '' };

function Models() {
  const providers = useApi<PublicProvider[]>('/providers');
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
  const save = useSend<boolean>(force => ['/providers', 'POST', { ...body(), models: list(form.models), force }]);
  const submit = (force: boolean) => save.mutate(force, { onSuccess: () => (setForm(EMPTY), test.reset()) });
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Any endpoint with an OpenAI-compatible API: a gateway, or your own model server. The Mastra agent can use these. Claude Code uses your
        Claude sign-in instead.
      </p>
      {providers.data?.map(p => (
        <Row
          key={p.id}
          provider={p}
          onEdit={() => (save.reset(), setForm({ ...EMPTY, name: p.id, baseUrl: p.baseUrl, auth: p.auth, models: p.models.join(', ') }))}
        />
      ))}
      <Card className="space-y-2">
        <Labeled label="Name"><input className={field} value={form.name} onChange={set('name')} placeholder="my-llm" data-testid="provider-name" /></Labeled>
        <Labeled label="Base URL"><input className={field} value={form.baseUrl} onChange={set('baseUrl')} placeholder="https://api.example.com/v1" data-testid="provider-url" /></Labeled>
        <Labeled label="API key (leave empty to keep a saved one)"><input className={field} type="password" autoComplete="off" value={form.apiKey} onChange={set('apiKey')} /></Labeled>
        <Labeled label="Send the key as">
          <select className={field} value={form.auth} onChange={set('auth')}>
            <option value="bearer">Authorization: Bearer</option>
            <option value="x-api-key">x-api-key</option>
          </select>
        </Labeled>
        <Labeled label="Extra headers, one Name: value a line (optional)"><textarea className={field} rows={2} value={form.headers} onChange={set('headers')} /></Labeled>
        <Labeled label="Model ids"><input className={field} value={form.models} onChange={set('models')} placeholder="qwen3-coder, llama-4" data-testid="provider-models" /></Labeled>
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

export default defineWebIntegration({ settings: [{ id: 'models', label: 'Models', group: 'Agents', order: 1.5, Component: Models }] });
