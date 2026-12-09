# Writing an integration

```
integrations/hello/
  integration.json   required
  server.ts     optional: routes and services
  web.tsx       optional: what it adds to the interface
  api.ts        optional: what other integrations may use (types, hooks, services, server helpers)
  ui.tsx        optional: parts of its pages that other integrations' pages may show
```

Another integration's other files are its own: import only its `api.ts`, or from a page its
`ui.tsx` (`test/boundaries.test.ts` checks). Keep pages out of `api.ts`, so the server never loads React.

Folders are discovered; there is no list to edit. Restart the server after adding one, and rebuild
(or use `pnpm dev`) for `web.tsx`.

`integration.json`:

```json
{ "id": "hello", "name": "Hello", "description": "Counts sessions.", "requires": ["sessions"] }
```

Optional: `category` (its heading under Settings → Integrations, such as `"Code and review"`),
`essential` (cannot be turned off), `defaultOff` (starts off because it widens what agents can do;
bringing in a universe that turns it on asks first), `extra` (starts off only to keep a new setup
simple; turning it on asks nothing, and also turns on anything off that it `requires`), and `env`,
its settings:

```json
"env": [{ "name": "HELLO_TOKEN", "description": "...", "required": true }]
```

Every entry gets a field under Settings → Integrations → Configure, with no interface to write. A
value saved there wins over the environment variable of the same name; saving reloads, and a value
the integration cannot start with is refused. Add `"type": "number" | "boolean" | "json"` for the
right field, and `"secret": true` for anything private: it is never shown again, and is removed from
the environment that agents and their commands inherit.

Without a `required` setting the integration stays off and the server starts without it.

`server.ts`:

```ts
import type { ServerSetup } from '@goalkeeper/sdk/server';
import { SessionsService } from '../sessions/api.ts';

const setup: ServerSetup = ctx => {
  const sessions = ctx.use(SessionsService);
  ctx.route('GET', '/hello', () => ({ sessions: sessions.list().length }));
};
export default setup;
```

`web.tsx`:

```tsx
import { Page } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi } from '@goalkeeper/sdk/web';
import { Hand } from 'lucide-react';

function Hello() {
  const hello = useApi<{ sessions: number }>('/hello');
  return <Page title="Hello">{hello.data?.sessions} sessions</Page>;
}

export default defineWebIntegration({
  rail: [{ id: 'hello', label: 'Hello', icon: Hand, to: '/hello', order: 10 }],
  routes: [{ path: '/hello', element: <Hello /> }],
});
```

Every integration's `web.tsx` loads with the app, so keep it small. Put pages and settings in a file
of their own (`Pages.tsx` by convention) and name them with `lazyPart`: they download the first time
they show. Keep in `web.tsx` only what every page shows, such as a panel entry or an overlay.

```tsx
import { defineWebIntegration, lazyPart } from '@goalkeeper/sdk/web';

const Hello = lazyPart(() => import('./Pages.tsx'), 'Hello');
```

For markdown, use `Markdown` from `@goalkeeper/sdk/ui`: it loads the renderer on first use.

## Server context

| Call | Use |
|---|---|
| `ctx.route(method, path, handler)` | An API route under `/api`. Return a value; throw `HttpError`. |
| `ctx.provide(key, value)` / `ctx.use(key)` | Offer or use a service. List the provider in `requires`. |
| `ctx.onDispose(fn)` | Stop timers and processes. |
| `ctx.holdReload(fn)` | Return a reason to refuse an integration reload just now. |
| `ctx.optional(key)` | A service from an integration listed under `optional`, or undefined while it is off. |
| `ctx.env(name)` | A setting the manifest declares, saved or from the environment; any other name throws. |
| `ctx.inbound(path, handler)` | An address at `/in/<path>` with no goalkeeper token. **The handler must authenticate every request.** |
| `ctx.dataDir` | Where to keep files. |

A route may return `new FileReply(path, type)` to send a file.

## Hooks: modding without touching anything

Every layer announces named events. A `before` handler may change what is about to happen or throw to
stop it; an `after` handler is told once it has.

```ts
import { MergeHook } from '../repos/api.ts';
import { ToolCallHook, TurnHook } from '../sessions/api.ts';

const setup: ServerSetup = ctx => {
  ctx.before(TurnHook, turn => ({ ...turn, instructions: `${turn.instructions}\nWrite British English.` }));
  ctx.before(ToolCallHook, call => {
    if (call.tool === 'Bash' && call.input.command.includes('rm -rf')) throw new Error('Not here');
  });
  ctx.before(MergeHook, () => {
    if (new Date().getDay() === 5) throw new Error('No merging on Fridays');
  });
};
```

| Event | `before` can change or block | `after` hears |
|---|---|---|
| `api.request` | any API call | the call and its result |
| `session.create` | a new session | the session |
| `turn` | prompt, instructions, environment, allowed hosts | the finished session |
| `turn.event` | what is kept and shown (blocking withholds it) | |
| `turn.compaction` | | the session |
| `tool.call` | the agent's tool call, before it runs | the call and its output |
| `tool.result` | set `feedback` for the agent to read | |
| `decision.add`, `decision.resolve` | a new card; a person's answer (refuse only) | the decision |
| `bot.wake` | the note, or let it sleep | the lead session |
| `bot.change` | a Bot's finished change, before it is measured or shown: revise it, add evidence | |
| `board.post` | a post | the message |
| `memory.write`, `dream` | a note; whether to dream | the dream |
| `knowledge.search` | the hits an agent's search returns: add your own source's | |
| `repo.merge` | a branch leaving (refuse only) | the same |
| `model.attempt` | which agent and model a try runs on; after a failure, whether and when to retry | how the try went |
| `store.write` | any record any integration saves or deletes | the same |
| `workflow.run` | | a run started, a step moved, or it ended |
| `fallback.chain` | which fallback chain a turn uses (set `chain`) | |

- `ctx.before(hook, handler, { priority })`: lower runs first, then load order. Each sees what the one
  before it returned. Return nothing to leave the payload alone.
- **A failing `before` blocks**, and an async one that takes 30 seconds (or its `limitMs`) blocks too. A failing `after`
  is logged and the others still run. Settings → Integrations shows what each one hooks and lately blocked.
- Where the event is raised synchronously (`turn.event`, `session.create`, `decision.add`, `fallback.chain`,
  `board.post`, `memory.write`, `dream`, `repo.merge`, `store.write`) a `before` must not be `async`.
- Hooking an event needs no `requires` entry. A literal name works from a folder with no imports:
  `ctx.before({ name: 'repo.merge' }, ...)`.
- Raise your own with `defineHook` in your `api.ts` and `ctx.hooks.filter` / `filterSync` / `emit`.
- Mods are trusted code in the server's own process. Install one as you would any dependency.

**Tool names differ by agent** (`Bash` in Claude Code, `mastra_workspace_execute_command` in Mastra),
and so do their inputs. `tool.result` feedback reaches Claude Code only. In Claude Code the hooks fail
closed if goalkeeper does not answer, but if Claude Code itself gives up on the hook command (60 s) it
carries on, so keep `tool.call` handlers quick and do not treat them as your only lock: the sandbox is.

`integrations/redact`, `watchdog` and `second-opinion` are mods made only of hooks.

## Screens without interface code

An integration with no `web.tsx` can still add pages. Declare them in `integration.json` and answer
each from a route of its own with a spec in Generative UI's components (Card, Stack, Heading, Text,
Stat, Badge, Table, Bars, Progress, Checklist):

```json
"screens": [{ "id": "week", "label": "Deploys this week" }]
```

```js
ctx.route('GET', '/deploy-tally/screens/week', () => ({
  root: 'card',
  elements: {
    card: { type: 'Card', props: { title: 'This week' }, children: ['total'] },
    total: { type: 'Stat', props: { label: 'Deploys', value: '9' } },
  },
}));
```

While it is on, each is listed under Screens beside the rail and redrawn every few seconds. A spec
is checked before it is drawn and nothing in it runs, so this is how integrations written for you by
Keeper, or brought in with a universe, add their own screens with no rebuild.

## Interface slots

`rail`, `routes`, `panel`, `sessionTabs`, `sessionActions`, `composerActions`, `composerModes`, `settings`,
`chatBlocks`, `overlays`, `commands`.

`commands` are one-step actions named `<area>.<verb>` (`workflow.new`, `theme.toggle`), with `to` (a page)
or `run(ctx)`. The palette lists them and Keeper can run them in your window, so a command only moves you
or changes how the app looks; anything that changes data stays a page with its own Save or a proposal.
`agent: false` keeps one from Keeper. Every rail page is also `go.<id>`, and every Settings section
`settings.<id>` (`useCommands()`, `runCommand()`).
See `packages/sdk/src/web.tsx`. An integration that throws shows an error in its own slot only.

## Extending other integrations

| To add | Call |
|---|---|
| An agent backend, with its models | `sessions.registerRunner` |
| MCP tools for agents, closed when the turn ends | `sessions.addTools` |
| A mode such as Ask | `sessions.registerMode` |
| A code host such as Azure DevOps | `codeHosts.register` (below) |
| Context, environment or prompt rewriting | `sessions.addContext(provider, label)`, `addEnv`, `addExpander`. The label names it on the Knowledge page |
| A search source for agents (vector store, docs site) | the `knowledge.search` hook in `integrations/knowledge/api.ts` |
| Anything before or after an event | a hook (above) |
| Something a person can approve | `inbox.registerAction`, then `inbox.add` |

Integrations are trusted code: they run in the server process with your privileges.

## Code hosts

GitHub, GitLab, Gitea and Bitbucket are integrations like any other: each registers a `CodeHost` with
`code-hosts`, which owns everything they have in common. The Open PR / Open MR button, the Code hosts
settings page, the choice of host per repository and issue triggers all work for any host registered here.

A host can drive a command line tool (`code-hosts/cli.ts`, as `github` and `gitlab` do with gh and glab)
or call its API with a saved token (`code-hosts/http.ts`, as `gitea` and `bitbucket` do). A token host
returns `via: 'token'` from `status()`, and Settings tells people to save a token rather than install a tool.

```ts
import { callApi, CodeHostsService, originOf } from '../code-hosts/api.ts';

const setup: ServerSetup = ctx => {
  const auth = () => `Bearer ${ctx.env('EXAMPLE_TOKEN')}`;
  const repo = (cwd: string) => `https://code.example.com/api/repos/${originOf(cwd).path.slice(-2).join('/')}`;
  ctx.onDispose(ctx.use(CodeHostsService).register({
    id: 'example',
    name: 'Example',
    change: { noun: 'pull request', short: 'PR', ref: '#' },
    serves: host => host === 'code.example.com',
    status: async () => ({ cli: 'EXAMPLE_TOKEN', via: 'token', installed: true, signedIn: !!ctx.env('EXAMPLE_TOKEN'), signIn: 'Save a token as EXAMPLE_TOKEN', install: '' }),
    openChange: async (cwd, { branch, title, body }) => {
      const made = await callApi<{ number: number; url: string }>('Example', `${repo(cwd)}/pulls`, { method: 'POST', auth: auth(), body: { head: branch, title, body } });
      return { url: made.url, number: made.number };
    },
    issues: async (cwd, { label, limit }) => callApi('Example', `${repo(cwd)}/issues?label=${label}&limit=${limit}`, { auth: auth() }),
  }));
};
```

List `code-hosts` in `requires`. A repository's host is worked out from the host name of its origin;
a person can pick another, or none, under Settings → Code hosts. Before a request is opened,
`change.open` lets a mod rewrite its title and body or refuse it; `after` hears its address. The
branch is pushed only after `repo.merge` has had its say, so principles still apply.

## Travelling with a universe

`portable` in `integration.json` lists the collections that are setup rather than history:
`{"collection": "name", "label": "Shown name"}`, plus any of `omit` (history fields), `learned`,
`credentials` (only in a locked export), `runs` (imported only if the person agrees), `arrive`
(what fields become unless they agree to keep them), `risky` (why a record needs agreement) and
`stamp`. `protective: true` marks an integration an import may not switch off unasked. A collection
nothing declares stays behind.

Integrations of your own go in the universe's `integrations/` folder (`server.mjs` or `server.ts`)
and are loaded only while switched on.

## Slash commands

What a person types after `/` in the composer. Offer them from the server, where they can rewrite the
message before the agent reads it:

```ts
sessions.addCommands(({ repoId, session }) => [
  { name: 'triage', description: 'Sort new issues by severity', hint: 'which label', from: 'Issue triage', expand: rest => `Triage the open issues${rest ? ` labelled ${rest}` : ''}.` },
]);
```

`from` is the heading it is listed under. Without `expand` the message goes to the agent as typed.
Or from `web.tsx`, for something that acts in the app instead of talking to the agent:

```tsx
chatCommands: [{ name: 'review', description: 'Another agent reads this change', run: async ({ sessionId, navigate }) => { /* ... */ } }]
```

Names are lower-case letters, digits and dashes; the first integration to take a name keeps it.
