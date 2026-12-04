import { Card, Page } from '@goalkeeper/sdk/ui';
import { defineWebIntegration } from '@goalkeeper/sdk/web';
import { CircleHelp } from 'lucide-react';

const topics = [
  ['Ask for something', 'Type on the home page. Enter sends, Shift+Enter makes a new line.'],
  ['Give a Bot a goal', 'Say what outcome it owns and how you know. It finds the work itself.'],
  ['Needs you', 'Approvals, choices and reports. Nothing merges until you say so.'],
  ['Playbooks', 'Save one under Settings → Knowledge, then start a message with !name.'],
  ['Integrations', 'Turn features on and off under Settings → Integrations.'],
];

function Help() {
  return (
    <Page title="Help">
      <div className="mx-auto max-w-xl space-y-2">
        {topics.map(([title, text]) => (
          <Card key={title}>
            <p className="text-sm font-medium">{title}</p>
            <p className="text-sm text-muted-foreground">{text}</p>
          </Card>
        ))}
      </div>
    </Page>
  );
}

export default defineWebIntegration({
  rail: [{ id: 'help', label: 'Help', icon: CircleHelp, to: '/help', order: 0, placement: 'bottom' }],
  routes: [{ path: '/help', element: <Help /> }],
});
