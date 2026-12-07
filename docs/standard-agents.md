# Standard Agents spec: verdict and goalkeeper design

2026-12-06 · Jay. How to use it today: [README, Standard Agents](../README.md#standard-agents).

## Verdict

Don't adopt it as goalkeeper's core format. Interoperate with it and borrow its best ideas.

The spec is well thought out, but it specifies a different thing than goalkeeper is. It defines how
one agent works inside its own runtime: the model loop, tools as in-process TypeScript, hooks,
threads and storage. goalkeeper sits a level above that. It hands goals to runners such as Claude
Code and Mastra, measures what they changed, and brings decisions to Needs you. To follow the spec in
full, goalkeeper would have to become a Standard Agents runtime, and Claude Code (our main runner)
could not run inside one.

The spec is also very young. It is at version 0.2.0, one company runs it, there is one runtime
(theirs, on Cloudflare), and npm has 4 published agent packages. The parts worth having are cheap to
take now: a runner that talks to any conforming runtime over its fixed HTTP API, typed `decide`
questions as a workflow step, tool progress labels, and a few packaging fields for share codes.
Revisit full adoption once it reaches 1.0 and a second independent runtime ships.

Philosophically we agree with it: a shared agent should be complete (its model, stop rules, gates
and composition), not just a prompt. We disagree on how agents are built and shared: npm packages are
too much friction for people who are not developers, so sharing stays built in (see
[SOUL.md](SOUL.md)).

## What the spec is

The Standard Agent Specification is an open (MIT) standard for writing an agent entirely in
TypeScript code so that it can be packed as an npm package, installed, and composed with other
agents. Its principle: an agent is deterministic software wrapped around non-deterministic model
output, coupled to a specific model.

| Part                 | What it defines                                                                                                                               |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Agent                | Exactly two sides, each backed by a human, a prompt (a model) or a handler (code). Stop rules: `sessionStop`, `stopTool`, `maxSteps`, `maxSessionTurns`. |
| Prompt               | System text, model name, tools, `requiredSchema` (zod) for inputs, reasoning level 0 to 100, prompt-level hooks.                              |
| Tool                 | `defineTool` with zod args and an `execute(state, args)` that runs in the runtime. Optional `uses`, `progressArgument`, `annotations`.          |
| Model and provider   | Model name, provider factory, fallbacks, prices per million tokens, capabilities.                                                             |
| Subagents            | Child agents declared on a side, each in its own persistent thread. Options: `blocking`, `maxInstances`, `immediate`, `hidden`, `optional`. Lifecycle tools are injected. |
| Hooks                | 14 interception points, such as `filter_messages`, `before_store_tool_result` and `tool_call_done`.                                           |
| Effects and handlers | Scheduled background work, and code that takes a side's turns instead of a model.                                                             |
| Threads              | Messages, per-thread files, a key-value store, a JS sandbox (`runCode`), Agent Skills, and typed `decide()` questions.                        |
| Thread Client API    | Fixed HTTP routes and a WebSocket stream, so one client works against any runtime.                                                            |
| Packaging            | An npm package exporting lazy registries of agents, prompts, tools, models and hooks, plus `__meta` and qualified names (`pkg/agent`).        |
| Users                | A per-user scope with values, endpoints and credential grants. Marked draft.                                                                  |

The current version is 0.2.0. The reference package `@standardagents/spec` is on its own version
line (0.45.14), separate from the spec's.

## What is strong

- **It covers the whole agent.** MCP covers tools and Agent Skills cover instructions, but neither
  covers the model, the stop rules or composition. This spec does, which is its real case for
  existing.
- **The writing is precise.** It uses MUST and SHOULD, lists definition-time errors, and gives exact
  stop order, context-assembly order and delivery rules. It reads like a spec, not marketing.
- **The human-in-the-loop model is clean.** A side backed by a human parks as `awaiting_human`, so an
  approval gate is just a child agent. That matches our Needs you idea closely.
- **Typed decisions are a good primitive.** `decide()` asks named questions of type choice, score or
  boolean and returns full probability distributions. It never applies a threshold for you and never
  touches the conversation.
- **Composition is careful about safety.** Installing a package does nothing until something
  composes it. A child's required parent hooks must be shown before it is added, and a missing one
  fails closed.
- **Tool progress is designed for UIs.** `progressArgument` lets the UI show "writing index.html"
  before the file content finishes streaming.
- **It works alongside the other standards.** Skills follow the Agent Skills format
  (agentskills.io), and the Thread Client API is fixed so any client can talk to any runtime.

## What is weak or immature

### Adoption and stability

| Signal                                                   | As of 2026-12-06                                                                                       |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Spec version                                             | 0.2.0. Version 0.1.0 had no handlers or subagent relationships, so the core shape changed between versions. |
| Runtimes                                                 | 1: Standard Agents Builder, from the spec's own authors, on Cloudflare Workers                          |
| Published agent packages on npm (keyword `standardagent`) | 4                                                                                                      |
| `@standardagents/spec` downloads                         | About 2,200 a week                                                                                     |
| Governance                                               | One company and one lead maintainer. They plan to donate it to a steward later.                        |
| Users scope                                              | Draft                                                                                                  |

It was announced at AI Engineer 2026 and has a Discord. Even so, "guaranteed to run the same in every
runtime" has only been tested against one runtime.

### Overlap with other standards

- **MCP:** Tools here are TypeScript functions running inside the runtime, not servers. An agent
  that needs an MCP tool still has to bridge it. goalkeeper already supports MCP (mcp-servers,
  mcp-server) and our runners use it natively.
- **Agent Skills:** The spec adopts Skills rather than competing with them. Our agent-plugins
  integration already loads skills in the agent-plugins.org format.
- **A2A:** Composition here happens only inside one runtime, through child threads. A2A is about
  agents in different systems talking to each other. The Thread Client API comes closest, and only
  between a client and a runtime.
- **Mastra:** It covers much of the same ground (agents, tools, workflows, model routing). We already
  build on Mastra.

### Fit with goalkeeper

- **TypeScript only, and code to run.** A shared agent is an npm package with `execute` functions.
  Installing one means running a stranger's code. goalkeeper's share codes are deliberately plain
  data, with nothing to execute and no server.
- **The runtime owns the loop.** A conforming runtime must assemble context, call the model and run
  tools itself. Claude Code and other ACP agents run their own loops, so they cannot be Standard
  Agents. A Bot that runs on Claude Code could never be exported faithfully.
- **No goals or measures.** The spec has no goal, measure, metric, repository or worktree, and no
  idea of "keep a change only if it helped." Those are the core of goalkeeper, so a Standard Agent
  export would drop them.
- **Built around Cloudflare.** The reference runtime uses Durable Objects (the spec even says queues
  must "survive DO eviction"). goalkeeper is one Node process with files for state.

## Design: what changes in goalkeeper

Bots, workflows and share codes stay as they are: plain data that runners act on. Standard Agents
comes in as one more pluggable integration, plus four ideas copied into our own formats. Everything
new is off by default (`extra: true`), as the minimal-default rule requires.

### 1. A Standard Agents runner (new integration `runner-standard-agents`)

- **What it does.** It registers an `AgentRunner` with SessionsService, just as runner-mastra does,
  and talks to any runtime that implements the spec's Thread Client API. Settings take a runtime
  address and a bearer token (stored in secrets), and Get started does not ask for them.
- **Picking an agent.** `models()` lists `GET /agents`, showing only primary agents. A Bot or
  workflow step chooses one the way it chooses a model today.
- **Running.** `run()` creates a thread with `POST /threads`, sends the prompt with
  `POST /threads/{id}/messages`, and follows the WebSocket stream using a single-use ticket.
  `message_chunk` frames become text, `tool_call_started` and `tool_call_done` become tool steps
  with their progress label, and `thread_status` ends the session.
- **The person's turn.** When a child parks as `awaiting_human`, it raises a Needs you decision. The
  answer goes back as a message on that thread, so their approval gates appear in the same inbox as
  ours.
- **Limit, stated in the UI.** A remote agent cannot see our worktree. The runner declares that it
  has no workspace, so Bots that change code cannot pick it. It fits workflow agent steps that read,
  triage or report, and calls to an agent hosted elsewhere.
- **Data model.** A session gains `external?: { kind: 'standard-agents', runtime, threadId }` so the
  session page can link to the remote thread. Nothing else changes.

### 2. A typed `decide` workflow step

- **Shape.** The step copies the spec's DecisionRequest:
  `{ kind: 'decide', title, context, questions, model? }`. Each question is `choice` (named
  options), `score` (an ordered rubric) or `boolean`. The output is
  `{{steps.<id>.json.answers.<q>}}` with full probabilities.
- **Thresholds belong to the person.** As in the spec, the step never turns a probability into yes or
  no. A `branch` step does that on a threshold the person wrote, such as
  `answers.risky.probability` above 0.7.
- **Where it shows.** The step gets a "judged" badge between "no model" and agent steps. guide.ts
  documents it so Keeper and the workflow builder can use it. Needs you rules can use a score
  question to file away low-stakes reports.
- **Why.** It gives workflows a cheap, inspectable model judgement without handing control to an
  agent. Because the shape matches the spec, a conforming runtime could run the same step later.

### 3. Tool progress labels

- `RunnerEvent` in sessions/api.ts gains an optional `progress` string.
- Mastra tools that goalkeeper defines declare a `progressArgument`, as in the spec.
  runner-claude-code fills `progress` from the arguments it already sees, such as a file path or the
  description of a Bash call.
- session-progress and grouped chat steps show the label ("writing Share.tsx") while the call
  streams.

### 4. Model facts

- Model entries in providers and fallbacks gain optional `inputPrice`, `outputPrice` and
  `cachedPrice` (USD per million tokens) and `capabilities` (`supportsImages`, `maxContextTokens`,
  `maxOutputTokens`), using the spec's field names.
- The Spend card uses those prices when a runner does not report cost. Settings can export and
  import the model list as the spec's ModelDefinition JSON, with the provider given by name only and
  never a key.

### 5. Share codes (`gk1`)

- **Additive manifest fields modeled on PackedMeta.** Codes gain `version` (semver, raised on each
  re-share), `author` (optional, a display name the person types), `packedAt`, and `requires`: the
  integrations and runners it needs, such as `runner-standard-agents` or `slack`.
- **Disclosure before adding.** This borrows the spec's rule that composition must disclose its
  parent hooks. The preview's "risky" list becomes a fixed disclosure block: every command it runs,
  every http host it calls, every action it takes, and every runner it needs. Add stays disabled
  until the person has seen it. These are optional fields, so existing `gk1` codes still open and no
  `gk2` is needed.
- **Still data only.** A share code never carries code to execute, unlike a Standard Agents package.

### 6. Import and export

- **No npm packages.** They are too much upkeep for people who are not developers. Sharing stays
  built in, as share codes and links.
- **Export a Bot or workflow (later, and lossy).** This writes an `agents/` scaffold. The Bot's goal,
  measure, may and ask-first become the side A prompt and side B becomes `{ human: true }`. A
  workflow's agent steps become prompts, and approvals become an `approval_gate` child. Measures,
  metrics, repeat and hillclimb steps, and repositories have no counterpart, so the export lists them
  as dropped. Only worth building once phase 3's gate is met.

### Not changing

- Bots are not rewritten as `defineAgent` code, and goalkeeper does not adopt the spec's thread, hook
  or storage model inside.
- Standard Agents packages are never executed in the goalkeeper process. Claude Code stays the main
  runner.

## Phases

Start with phase 1. It touches only new or optional code.

```
Phase 1 Connect  ──>  Phase 2 Borrow  ──>  [gate: spec 1.0 + second runtime + Users not draft]  ──>  Phase 3 Adopt more
   shipped             shipped                                                                        not started
```

1. **Connect.** Build `runner-standard-agents` (off by default), add price and capability fields to
   model entries, and add the manifest and disclosure block to share codes. Test the runner against
   a scripted fake runtime in `test/`, since tests must never start a real model.
2. **Borrow.** Add the `decide` workflow step and its guide entry, tool progress labels across
   runners and session-progress, and complete share codes: a shared Bot or workflow also carries its
   model choice, stop limits and approval gates, so it arrives whole, as the spec's philosophy asks.
3. **Adopt more, only after the gate.** The gate is: the spec reaches 1.0, a second independent
   runtime ships, and the Users scope is no longer a draft. Then build the lossy export and
   reconsider running packages on a runtime that goalkeeper hosts.

The improvement loop can check the gate once a month with no extra work: read the spec's version and
its runtimes page.

### Where the build stands (2026-12-07)

Phases 1 and 2 are on main. Not built yet from phase 1: the `awaiting_human` to Needs you decision
(the turn ends and the person replies in the session), the `session.external` link, and hiding the
runner from Bots that change code. The runner's tests use a scripted connection, so the real
WebSocket path is untested, and the `decide` step is untested against a real model. Fallback chains
travel in share codes by name only, not their definition.

## Sources

- [standardagents/spec on GitHub](https://github.com/standardagents/spec): spec text for 0.1.0 and
  0.2.0, read in full from the repository at commit #51 (2026-12-01)
- [standardagentspec.org](https://standardagentspec.org/): overview, runtimes and community pages
- [@standardagents/spec on npm](https://www.npmjs.com/package/@standardagents/spec): version 0.45.14
  and weekly downloads
- [npm search for the keyword standardagent](https://www.npmjs.com/search?q=keywords%3Astandardagent):
  4 packages
- [Agents need a shared runtime, Schroeder says](https://www.startuphub.ai/ai-news/technology/2026/agents-need-a-shared-runtime-schroeder-says):
  coverage of the AI Engineer 2026 announcement
- goalkeeper at main `6ac7254`: `integrations/bots`, `integrations/workflows/api.ts`,
  `integrations/universes`, `integrations/agent-plugins`, `integrations/runner-mastra`
