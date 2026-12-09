/** Ask me first: a picker in the session header and the waiting card at the end of its chat. */
import type { Session } from '@goalkeeper/sdk';
import { defineWebIntegration, useApi, useSend } from '@goalkeeper/sdk/web';
import type { Level } from './api.ts';
import { Asks } from './ui.tsx';

interface State {
  level: Level;
  default: Level;
  asks: boolean;
}
const SHORT: Record<Level, string> = { never: 'Never asks', commands: 'Asks before commands', changes: 'Asks before changes' };

function Picker({ session }: { session: Session }) {
  const state = useApi<State>(`/ask-first/sessions/${session.id}`, { interval: 10_000 });
  const set = useSend<Level>(level => [`/ask-first/sessions/${session.id}`, 'POST', { level }]);
  const keep = useSend<Level>(level => ['/ask-first', 'POST', { level }]);
  if (!state.data?.asks) return null;
  const { level } = state.data;
  return (
    <span className="hidden shrink-0 items-center gap-1 text-xs md:flex">
      <select
        className="rounded-md bg-transparent px-1 py-1 text-xs text-muted-foreground outline-none hover:text-foreground"
        value={level}
        onChange={e => set.mutate(e.target.value as Level)}
        aria-label="Ask me first"
        title="Whether the agent stops to ask you before it runs a command or changes a file"
      >
        {(Object.keys(SHORT) as Level[]).map(l => (
          <option key={l} value={l}>
            {SHORT[l]}
          </option>
        ))}
      </select>
      {level !== state.data.default && (
        <button className="text-muted-foreground underline hover:text-foreground" onClick={() => keep.mutate(level)}>
          Use for new sessions
        </button>
      )}
    </span>
  );
}

export default defineWebIntegration({
  sessionActions: [{ id: 'ask-first', Component: Picker }],
  chatBlocks: [{ id: 'ask-first', Component: Asks }],
});
