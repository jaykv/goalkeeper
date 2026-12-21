/**
 * A tool's own page in the chat, and the host's side of MCP Apps. The page runs with no origin of its own: it
 * cannot see this one, its storage or its key, and says what it wants in messages. It may ask its own server;
 * a message to the agent or a link out waits for the person's press.
 */
import { Button, Problem } from '@goalkeeper/sdk/ui';
import { api, useApi, useSend } from '@goalkeeper/sdk/web';
import { AppWindow } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Csp, Json, View } from './api.ts';
import { reaches, sealed } from './policy.ts';

const VERSION = '2026-01-26';
const MAX_HEIGHT = 900;
const MAX_ASKS = 8;

const isJson = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value);
const textIn = (content: unknown) => (Array.isArray(content) ? content : []).flatMap(c => (isJson(c) && typeof c.text === 'string' ? [c.text] : [])).join('\n').trim();
const webAddress = (value: unknown) => {
  try {
    const url = new URL(String(value));
    return /^https?:$/.test(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
};

/** The app's colours under the names the extension gives them. */
function look() {
  const style = getComputedStyle(document.documentElement);
  const v = (name: string) => style.getPropertyValue(name).trim() || undefined;
  const dark = document.documentElement.classList.contains('dark');
  const body = getComputedStyle(document.body);
  const variables = {
    '--color-background-primary': v('--card') ?? v('--color-card'),
    '--color-background-secondary': v('--muted') ?? v('--color-muted'),
    '--color-text-primary': v('--foreground') ?? body.color,
    '--color-text-secondary': v('--muted-foreground') ?? v('--color-muted-foreground'),
    '--color-border-primary': v('--border') ?? v('--color-border'),
    '--font-sans': 'system-ui, sans-serif',
    '--font-mono': 'ui-monospace, monospace',
  };
  return { theme: dark ? 'dark' : 'light', styles: { variables: Object.fromEntries(Object.entries(variables).filter(([, value]) => value)) } };
}

type Wish = { kind: 'say'; text: string } | { kind: 'open'; url: string };

export default function Sealed({ view }: { view: View }) {
  const path = `/sessions/${view.sessionId}/views/${view.id}`;
  const page = useApi<{ html: string; csp?: Csp }>(`${path}/page`, { interval: false });
  const say = useSend<string>(text => [`/sessions/${view.sessionId}/messages`, 'POST', { text }]);
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(180);
  const [wish, setWish] = useState<Wish>();
  const loads = useRef(0);
  const [left, setLeft] = useState(false);

  useEffect(() => {
    let begun = false;
    let asking = 0;
    const post = (message: object) => frame.current?.contentWindow?.postMessage({ jsonrpc: '2.0', ...message }, '*');
    const context = () => ({
      ...look(),
      displayMode: 'inline',
      availableDisplayModes: ['inline'],
      containerDimensions: { width: frame.current?.clientWidth ?? 600, maxHeight: MAX_HEIGHT },
      locale: navigator.language,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      userAgent: 'goalkeeper',
      platform: 'web',
    });
    async function answer(method: string, params: Json): Promise<object> {
      switch (method) {
        case 'ui/initialize':
          return {
            protocolVersion: VERSION,
            hostInfo: { name: 'goalkeeper', version: '1' },
            hostCapabilities: { openLinks: {}, serverTools: {}, serverResources: {}, logging: {}, message: { text: {} }, updateModelContext: { text: {}, structuredContent: {} } },
            hostContext: context(),
          };
        case 'ping':
          return {};
        case 'ui/request-display-mode':
          return { mode: 'inline' };
        case 'ui/open-link': {
          const url = webAddress(params.url);
          if (!url) throw new Error('Only web addresses open');
          setWish({ kind: 'open', url });
          return {};
        }
        case 'ui/message': {
          const text = textIn(params.content);
          if (!text) throw new Error('Only words can be sent');
          setWish({ kind: 'say', text: text.slice(0, 4000) });
          return {};
        }
        case 'ui/update-model-context':
        case 'tools/call':
        case 'resources/read':
        case 'resources/list':
          if (asking >= MAX_ASKS) throw new Error('Too many requests at once');
          asking++;
          try {
            return await api<object>(path, 'POST', { method, params });
          } finally {
            asking--;
          }
      }
      throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
    }
    const hear = (event: MessageEvent) => {
      // By the window it came from: a page without an origin has no other name.
      if (!frame.current || event.source !== frame.current.contentWindow || !isJson(event.data) || event.data.jsonrpc !== '2.0') return;
      const { id, method } = event.data;
      const params = isJson(event.data.params) ? event.data.params : {};
      if (typeof method !== 'string') return;
      if (id !== undefined)
        return void answer(method, params).then(
          result => post({ id, result: result ?? {} }),
          (error: Error & { code?: number }) => post({ id, error: { code: error.code ?? -32603, message: error.message } }),
        );
      if (method === 'ui/notifications/initialized') {
        begun = true;
        post({ method: 'ui/notifications/tool-input', params: { arguments: view.input } });
        post({ method: 'ui/notifications/tool-result', params: view.result });
      }
      if (method === 'ui/notifications/size-changed' && typeof params.height === 'number' && params.height > 0) setHeight(Math.min(MAX_HEIGHT, Math.ceil(params.height)));
    };
    window.addEventListener('message', hear);
    const theme = new MutationObserver(() => begun && post({ method: 'ui/notifications/host-context-changed', params: context() }));
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => {
      window.removeEventListener('message', hear);
      theme.disconnect();
    };
    // A view never changes once open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.id]);

  const others = reaches(page.data?.csp);
  const name = view.tool.replace(/[-_]/g, ' ') || 'View';
  return (
    <section aria-label={`${name}, from ${view.server}`} className="space-y-2" data-testid="mcp-view">
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <AppWindow size={13} aria-hidden />
        <span className="font-medium text-foreground first-letter:uppercase">{name}</span>
        <span>from {view.server}</span>
        {others.length > 0 && <span className="min-w-0 truncate" title={others.join(', ')}>· can reach {others.join(', ')}</span>}
      </p>
      <Problem error={page.error ?? say.error} />
      {left ? (
        <p className="text-sm text-muted-foreground">It tried to go to another page, so it was closed.</p>
      ) : (
        page.data && (
          <iframe
            ref={frame}
            title={`${name}, from ${view.server}`}
            sandbox="allow-scripts allow-forms"
            referrerPolicy="no-referrer"
            srcDoc={sealed(page.data.html, page.data.csp)}
            className="w-full rounded-lg bg-transparent"
            style={{ height }}
            onLoad={() => ++loads.current > 1 && setLeft(true)}
          />
        )
      )}
      {wish && (
        <div className="flex items-start gap-2 rounded-lg border border-border bg-background px-3 py-2 text-sm" role="group" aria-label="What the view asks">
          <p className="min-w-0 flex-1 break-words">
            <span className="text-muted-foreground">{wish.kind === 'say' ? 'Send to the agent: ' : 'Open '}</span>
            {wish.kind === 'say' ? wish.text : wish.url}
          </p>
          {wish.kind === 'say' ? (
            <Button size="sm" variant="primary" disabled={say.isPending} onClick={() => say.mutate(wish.text, { onSuccess: () => setWish(undefined) })}>Send</Button>
          ) : (
            <a className="shrink-0 rounded-md bg-foreground px-2.5 py-1 text-xs font-medium text-background" href={wish.url} target="_blank" rel="noopener noreferrer" onClick={() => setWish(undefined)}>Open</a>
          )}
          <Button size="sm" variant="ghost" onClick={() => setWish(undefined)}>No</Button>
        </div>
      )}
    </section>
  );
}
