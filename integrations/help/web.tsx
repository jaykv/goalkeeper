import { Card, Page } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useSlots } from '@goalkeeper/sdk/web';
import { CircleHelp } from 'lucide-react';
import { Link } from 'react-router';

const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** How the pieces fit, in the order a newcomer meets them. */
const ideas: { title: string; text: string; to?: string; link?: string }[] = [
  { title: 'Needs you is the one place to check', text: 'Approvals, choices and reports land there. Nothing merges or ships until you say so. Snooze what can wait.', to: '/needs-you', link: 'Open Needs you' },
  { title: 'Ask for something', text: 'Type on the home page and an agent starts a session in the repository you are working in.', to: '/', link: 'Start a session' },
  { title: 'Give a Bot a goal', text: 'Say what outcome it owns and how you know it is met. It wakes on its own, finds the work, and asks you only when it must.', to: '/bots/new', link: 'New Bot' },
  { title: 'Workflows chain steps', text: 'Agent steps, checks and your approval, run by hand, on a schedule or when something happens.', to: '/workflows', link: 'See workflows' },
  { title: 'Overview shows how it is going', text: 'What is running, what held, what it cost, and what waits for you, at a glance. Arrange its sections to suit you.', to: '/overview', link: 'Open Overview' },
  { title: 'Make it yours', text: 'Pick a role preset, a theme and a layout, and turn integrations on or off.', to: '/settings', link: 'Open Settings' },
];

const keys: [string, string][] = [
  [`${mac ? '⌘' : 'Ctrl'} K`, 'Go anywhere, or start something'],
  ['j / k', 'Move through Needs you'],
  ['s, then 1 2 3', 'Snooze the open item in Needs you'],
  ['o', 'Open the session behind it'],
  ['Enter', 'Send a message'],
  ['Shift Enter', 'New line in a message'],
  ['!name', 'Start a message with a saved playbook'],
];

function Help() {
  const { rail } = useSlots();
  const places = [...rail].filter(r => r.id !== 'help').sort((a, b) => a.order - b.order);
  return (
    <Page title="Help">
      <div className="mx-auto max-w-3xl space-y-8">
        <section className="space-y-2">
          <h2 className="text-sm font-medium">How it fits together</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            {ideas.map(i => (
              <Card key={i.title} className="space-y-1">
                <p className="text-sm font-medium">{i.title}</p>
                <p className="text-sm text-muted-foreground">{i.text}</p>
                {i.to && (
                  <Link to={i.to} className="inline-block pt-1 text-xs underline underline-offset-2 hover:text-foreground">
                    {i.link}
                  </Link>
                )}
              </Card>
            ))}
          </div>
        </section>

        <section className="space-y-2">
          <h2 className="text-sm font-medium">Keys</h2>
          <Card>
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
              {keys.map(([k, what]) => (
                <div key={k} className="contents">
                  <dt>
                    <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-xs">{k}</kbd>
                  </dt>
                  <dd className="text-muted-foreground">{what}</dd>
                </div>
              ))}
            </dl>
          </Card>
        </section>

        <section className="space-y-2">
          <h2 className="text-sm font-medium">Every page that is switched on</h2>
          <div className="grid grid-cols-2 gap-1 sm:grid-cols-3">
            {places.map(({ id, label, icon: Icon, to }) => (
              <Link key={id} to={to} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-card">
                <Icon size={15} /> {label}
              </Link>
            ))}
          </div>
          <p className="px-2 text-xs text-muted-foreground">
            Missing something? Turn it on under{' '}
            <Link to="/settings/integrations" className="underline underline-offset-2 hover:text-foreground">Settings → Integrations</Link>.
          </p>
        </section>
      </div>
    </Page>
  );
}

export default defineWebIntegration({
  rail: [{ id: 'help', label: 'Help', icon: CircleHelp, to: '/help', order: 0, placement: 'bottom' }],
  routes: [{ path: '/help', element: <Help /> }],
});
