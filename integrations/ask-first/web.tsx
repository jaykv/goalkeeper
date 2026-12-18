/** Ask me first: a picker beside a session's composer and the waiting card at the end of its chat. */
import { Menu } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi, useSend } from '@goalkeeper/sdk/web';
import type { Level } from './api.ts';
import { Asks } from './ui.tsx';

interface State {
  level: Level;
  default: Level;
  asks: boolean;
}
const SHORT: Record<Level, string> = { never: 'Never asks', commands: 'Asks before commands', changes: 'Asks before changes' };

/** Beside the send button: how often this session's agent stops to ask, chosen where you write to it. */
function Picker({ sessionId }: { sessionId?: string }) {
  const state = useApi<State>(`/ask-first/sessions/${sessionId}`, { interval: 10_000, enabled: !!sessionId });
  const set = useSend<Level>(level => [`/ask-first/sessions/${sessionId}`, 'POST', { level }]);
  const keep = useSend<Level>(level => ['/ask-first', 'POST', { level }]);
  if (!sessionId || !state.data?.asks) return null;
  const { level } = state.data;
  const KEEP = 'keep';
  return (
    <Menu
      aria-label="Ask me first"
      place="above"
      className="px-1.5 py-1 text-xs text-muted-foreground hover:text-foreground"
      title="Whether the agent stops to ask you before it runs a command or changes a file"
      label={SHORT[level]}
      items={[
        ...(Object.keys(SHORT) as Level[]).map(l => ({ id: l, label: SHORT[l], active: l === level })),
        ...(level !== state.data.default ? [{ id: KEEP, label: 'Use this for new sessions', title: `New sessions now: ${SHORT[state.data.default].toLowerCase()}` }] : []),
      ]}
      pick={l => (l === KEEP ? keep.mutate(level) : set.mutate(l as Level))}
    />
  );
}

export default defineWebIntegration({
  composerActions: [{ id: 'ask-first', Component: Picker }],
  chatBlocks: [{ id: 'ask-first', Component: Asks }],
});
