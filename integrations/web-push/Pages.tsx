import { ago, Button, Card, Problem } from '@goalkeeper/sdk/ui';
import { api, useApi, useSend } from '@goalkeeper/sdk/web';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';

interface Info {
  publicKey: string;
  subscribers: { id: string; label: string; createdAt: number }[];
}

const supported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

/** The key as the push manager wants it. */
const bytes = (base64url: string) => {
  const raw = atob((base64url + '='.repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
};

/** A name for this browser that a person would recognise in the list. */
const label = () => {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'A browser';
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
};

export function Notifications() {
  const info = useApi<Info>('/web-push', { interval: 10_000 });
  const [here, setHere] = useState<PushSubscription | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const test = useSend<void, { sent: number }>(() => ['/web-push/test']);
  const remove = useSend<string>(id => [`/web-push/subscribers/${id}`, 'DELETE']);

  useEffect(() => {
    if (!supported()) return;
    void navigator.serviceWorker.getRegistration('/').then(r => r?.pushManager.getSubscription()).then(s => setHere(s ?? null));
  }, []);

  const turnOn = async () => {
    setBusy(true);
    setError(null);
    try {
      if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications are blocked for this site. Allow them in the browser’s site settings.');
      const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(info.data!.publicKey) });
      await api('/web-push/subscribers', 'POST', { subscription: subscription.toJSON(), label: label() });
      setHere(subscription);
      void info.refetch();
    } catch (e) {
      setError(e as Error);
    } finally {
      setBusy(false);
    }
  };

  const turnOff = async () => {
    if (!here) return;
    setBusy(true);
    await api('/web-push/unsubscribe', 'POST', { endpoint: here.endpoint }).catch(() => undefined);
    await here.unsubscribe().catch(() => undefined);
    setHere(null);
    setBusy(false);
    void info.refetch();
  };

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Needs you is the one place to check. Let this browser tell you when something lands there, even with goalkeeper closed. Nothing else is sent.
      </p>
      <Card className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">This browser</p>
          <p className="text-xs text-muted-foreground">
            {!supported()
              ? 'This browser cannot receive notifications. On an iPhone, add goalkeeper to the Home Screen first.'
              : !window.isSecureContext
                ? 'Notifications need https or this machine’s own address.'
                : here
                  ? 'Notifies you when something needs you.'
                  : 'Not notified.'}
          </p>
        </div>
        {supported() && window.isSecureContext && (
          <div className="flex gap-2">
            {here ? (
              <>
                <Button size="sm" variant="ghost" disabled={test.isPending} onClick={() => test.mutate()}>
                  Send a test
                </Button>
                <Button size="sm" disabled={busy} onClick={() => void turnOff()}>
                  Stop
                </Button>
              </>
            ) : (
              <Button size="sm" variant="primary" disabled={busy || !info.data} onClick={() => void turnOn()} data-testid="push-on">
                Notify this browser
              </Button>
            )}
          </div>
        )}
      </Card>
      <Problem error={error ?? test.error} />
      <Elsewhere />
      {(info.data?.subscribers.length ?? 0) > 0 && (
        <div className="space-y-1.5 pt-2">
          <h3 className="px-1 text-sm font-medium">Notified</h3>
          <Card className="divide-y divide-border !p-0">
            {info.data!.subscribers.map(s => (
              <div key={s.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <p className="text-sm">
                  {s.label} <span className="text-xs text-muted-foreground">· since {ago(s.createdAt)}</span>
                </p>
                <Button size="sm" variant="ghost" onClick={() => remove.mutate(s.id)}>
                  Remove
                </Button>
              </div>
            ))}
          </Card>
        </div>
      )}
    </div>
  );
}

interface Other {
  id: string;
  name: string;
  category?: string;
  requires: string[];
  enabled: boolean;
  missing: string[];
}

/** The other ways Needs you can reach you (phone, chat), found where they are actually set up. */
function Elsewhere() {
  const all = useApi<Other[]>('/integrations', { interval: false }).data ?? [];
  const others = all.filter(o => o.id !== 'web-push' && o.id !== 'mcp-server' && o.category === 'Connections' && o.requires.includes('needs-you'));
  if (!others.length) return null;
  return (
    <div className="space-y-1.5 pt-2">
      <h3 className="px-1 text-sm font-medium">Somewhere else</h3>
      <Card className="divide-y divide-border !p-0">
        {others.map(o => (
          <div key={o.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
            <div>
              <p className="text-sm">{o.name}</p>
              <p className="text-xs text-muted-foreground">{!o.enabled ? 'Off' : o.missing.length ? 'On, but needs setting up' : 'On'}</p>
            </div>
            <Button size="sm" variant="ghost" render={<Link to={`/settings/integrations?q=${encodeURIComponent(o.name)}`} />}>
              {!o.enabled ? 'Turn on' : o.missing.length ? 'Set up' : 'Change'}
            </Button>
          </div>
        ))}
      </Card>
    </div>
  );
}
