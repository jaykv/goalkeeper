# Writing an integration

```
integrations/hello/
  integration.json   required
  server.ts     optional: routes and services
  web.tsx       optional: what it adds to the interface
```

Folders are discovered; there is no list to edit. Restart the server after adding one, and rebuild
(or use `pnpm dev`) for `web.tsx`.

`integration.json`:

```json
{ "id": "hello", "name": "Hello", "description": "Counts sessions.", "requires": ["sessions"] }
```

Optional: `essential` (cannot be turned off), `defaultOff`, and `env`, the variables it reads:

```json
"env": [{ "name": "HELLO_TOKEN", "description": "...", "required": true }]
```

Without a `required` variable the integration stays off and the server starts without it.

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

## Server context

| Call | Use |
|---|---|
| `ctx.route(method, path, handler)` | An API route under `/api`. Return a value; throw `HttpError`. |
| `ctx.provide(key, value)` / `ctx.use(key)` | Offer or use a service. List the provider in `requires`. |
| `ctx.onDispose(fn)` | Stop timers and processes. |
| `ctx.holdReload(fn)` | Return a reason to refuse an integration reload just now. |
| `ctx.env(name)` | A variable the manifest declares; any other name throws. |
| `ctx.dataDir` | Where to keep files. |

A route may return `new FileReply(path, type)` to send a file.

## Interface slots

`rail`, `routes`, `panel`, `sessionTabs`, `sessionActions`, `composerActions`, `composerModes`, `settings`.
See `packages/sdk/src/web.tsx`. An integration that throws shows an error in its own slot only.

## Extending other integrations

| To add | Call |
|---|---|
| An agent backend, with its models | `sessions.registerRunner` |
| MCP tools for agents, closed when the turn ends | `sessions.addTools` |
| A mode such as Ask | `sessions.registerMode` |
| Context, environment or prompt rewriting | `sessions.addContext`, `addEnv`, `addExpander` |
| Work after a turn | `sessions.onTurnEnd` |
| Something a person can approve | `inbox.registerAction`, then `inbox.add` |

Integrations are trusted code: they run in the server process with your privileges.
