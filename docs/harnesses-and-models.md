# Harnesses and models for each job

2026-12-08 · Jay. A design, not built yet. Read before changing a runner, Settings › Models, fallbacks,
or anything that starts a session for a purpose (review, Keeper, summaries, decide steps).

> **You choose who does each job, once, in plain words. Everything that starts an agent asks the
> table, and every session says which row it came from.**

## What Jay asked for

1. Wrap the coding-agent harnesses people already pay for and are signed in to (Claude Code, Codex,
   Gemini CLI, OpenCode, Cursor and the like), the way t3code does, rather than selling or proxying
   tokens.
2. Pick different models for different purposes: writing code, a second opinion, Keeper, summaries,
   cheap routine steps.

## What we have today

goalkeeper already wraps harnesses. Every agent is an `AgentRunner` (`integrations/sessions/api.ts`):
`unavailable()`, optional `models()`, and `run()` that streams `RunnerEvent`s and returns a `resumeId`
and `usage`. Four runners exist:

| Runner                   | How it talks                         | Model choice                                   | Resume                  | Approvals                               | Sandbox                         |
| ------------------------ | ------------------------------------ | ---------------------------------------------- | ----------------------- | --------------------------------------- | ------------------------------- |
| `runner-claude-code`     | `claude --print`, stream-json        | One, from `GOALKEEPER_CLAUDE_MODEL`; ignores the session's model | Yes (`--resume`)        | None asked: tools are fixed, the sandbox auto-allows | Claude Code's OS sandbox, ours set, fail closed |
| `runner-acp` (extra)     | ACP over stdio                       | None                                           | No (replays a transcript) | Answered by policy (read-only, tool hooks), never "always" | macOS `sandbox-exec` keeps it off our records; nothing on Linux |
| `runner-mastra`          | In process                           | Providers in Settings › Models                 | Replays history         | Tool hooks                              | Ours                            |
| `runner-standard-agents` | HTTP + WebSocket                     | Agents listed as models                        | Thread id               | Turn ends, person replies               | Theirs, away from repos         |

Who picks the model today is scattered. A session takes `runner` and `model` from whoever starts it:
a Bot (`Bot.runner`, `Bot.model`), a workflow step (`step.runner ?? wf.runner`, `step.model`), the
Keeper's request body, evals and wiki bodies. Review and Second opinion reuse the runner of the
session they read (`target.runner`), so the writer marks its own work with the same model. When
nothing is said, `runnerFor()` takes the first runner that is available, and its first model. The
fallbacks integration already has chains matched on `runner`, `model`, `bot`, `project`, `mode`.

So the plumbing is there. What is missing is (a) harnesses as things you see, sign in to and test,
instead of env JSON, (b) the CLIs' own sessions, approvals, model lists and usage carried through,
and (c) one place that says which agent does which job.

## What t3code does, and what we borrow

t3code is a local server that starts each provider's own harness, translates its protocol into one
event stream, and serves that to web and desktop clients. Codex is driven through
`codex app-server` (JSON-RPC on stdio), Claude Code through the Claude Agent SDK, and a long tail
through ACP. Auth is each CLI's own login on the machine (`codex login`, `claude auth login`); t3code
never holds tokens. Each adapter implements one shape: start, stop, send turn, interrupt, answer an
approval, answer a question, read and roll back a thread, and a stream of events. Adapters declare
capabilities, for example whether a model can change in the session, needs a restart, or cannot.

Borrow:

- **One adapter shape with declared capabilities**, so the interface can say "this agent cannot
  change model mid-session" instead of failing.
- **Login lives in the CLI.** We show who you are signed in as and run the CLI's own sign-in; we
  never copy a subscription token.
- **Account and plan detection** (Codex reports API key vs ChatGPT plan), so we only offer models the
  plan can use.
- **Permission mode separate from interaction mode**, and a fallback to the most careful mode when a
  harness cannot do the one asked for.
- **Handoff with a budgeted history** when a session moves to another harness (t3code caps it at 16k
  tokens and never cuts the newest prompt).
- **Native transports for the two big ones, ACP for the rest.** Writing one adapter per vendor does
  not scale; ACP already covers Gemini CLI, OpenCode, Cursor and others, and has a registry.

Do not borrow: a thread list as the main screen (Needs you stays the one place to check), or
approvals as the normal way of working. Our floor, gates and sandbox answer what a command can
answer; a person sees an approval only at a real fork.

## The design

### 1. A harness is a runner that says what it can do

Keep `AgentRunner` as the one extension point and widen it with optional, declared parts. Nothing new
is required of the runners that exist.

```ts
interface AgentRunner {
  id: string;
  label: string;
  unavailable(): string | undefined;
  models?(): { id: string; label: string; family?: string; tier?: 'fast' | 'balanced' | 'strongest' }[];
  run(request: RunRequest): Promise<{ resumeId?: string; usage?: Usage }>;

  /** New, all optional. */
  can?: {
    resume: boolean;                 // keeps its own conversation
    modelSwitch: 'in-session' | 'restart' | 'no';
    approvals: boolean;              // asks before acting, and we can answer
    sandbox: 'ours' | 'theirs' | 'none';
    usage: 'tokens' | 'cost' | 'plan' | 'none';
  };
  /** Who the CLI is signed in as, and on what plan. Read from the CLI, never stored. */
  account?(): Promise<{ signedIn: boolean; as?: string; plan?: string; resetsAt?: number }>;
  /** The command a person runs to sign in, shown in a terminal tab. */
  signIn?: { command: string; args: string[] };
}
```

And one new event, so a harness can ask:

```ts
| { type: 'ask'; id: string; kind: 'command' | 'edit' | 'read' | 'network' | 'question';
    what: string; options: { id: string; label: string }[] }
```

`RunRequest` gains `answer(id) => Promise<string>`. The sessions service answers an `ask` in this
order, stopping at the first that decides:

1. **The floor** (forbidden actions, protected paths, read-only mode, tool hooks): refuse.
2. **The sandbox**: a command the sandbox already confines is allowed.
3. **The Bot's trust stage**: a Bot running alone gets the policy answer; a supervised Bot's ask goes
   to Needs you as one card.
4. **A person in the session**: shown inline, answered in a keystroke.

This keeps AGENTS.md's rule: nothing lets an agent merge, push or answer a decision without a person.

### 2. Three transports cover every harness

| Transport                | Harnesses                                           | Why                                                                 |
| ------------------------ | --------------------------------------------------- | ------------------------------------------------------------------- |
| Claude Code (native)     | Claude Code                                         | Exists. Add `--model` per session, a model list, `account()`.       |
| Codex app-server (native)| Codex                                               | Approvals, resume, plan detection and model list are first class there |
| ACP                      | Gemini CLI, OpenCode, Cursor, Codex via adapter, any ACP registry agent | Exists. Add `session/load` resume and model choice where the agent offers them |

Each harness is a **preset** in `runner-acp` (or its own runner for the natives): a label, the command
to find it (`gemini --version`), its args, its sign-in command, where its login lives. Settings lists
the presets it finds on the machine; turning one on is a tick, not a JSON env var. The
`GOALKEEPER_ACP_AGENTS` env stays for anything not in the list.

Each harness is an integration in **Agents and models**, `extra` except Claude Code, so a new setup
stays minimal and a harness you do not have never shows.

### 3. Sign-in is the CLI's, and secrets stay out of the agent's reach

- goalkeeper runs the person's own CLI, which reads its own login (`~/.claude`, `~/.codex`,
  `~/.gemini`). We never read, copy or store a subscription token. **Sign in** opens a terminal tab
  running the CLI's own sign-in command; **Signed in as … on …** comes from `account()`.
- API keys, for people without a subscription, go in Secrets as today and are passed as env to that
  harness only.
- The harness's login folder is added to the private paths its agent's commands cannot read, so a
  shell command inside the session cannot copy the credential the harness itself uses.
- On Linux, an ACP harness runs inside bubblewrap with the session copy writable and the private paths
  hidden, matching what `sandbox-exec` does on macOS. A harness we cannot confine says
  **Not sandboxed** on its card.
- A subscription is one person's. On a server several people use, the card says so and suggests an API
  key instead. We do not pool one person's login for others.

### 4. Who does each job: the purposes table

A short, fixed list of jobs, named for what people see, not for our integrations:

| Job                  | Used by                                                     | Default, in plain words                                |
| -------------------- | ----------------------------------------------------------- | ------------------------------------------------------ |
| **Writing code**     | Sessions, Bots, workflow agent steps                        | Your first signed-in agent, its strongest model        |
| **Planning**         | Plan first, a Bot's lead session, forks                     | Same as Writing code                                   |
| **Second opinion**   | Review, Second opinion, judged eval steps                   | A different agent from the one that wrote it, if you have one; otherwise the same agent's strongest model |
| **Keeper**           | The Keeper corner (helper)                                  | The fastest model of Writing code's agent              |
| **Reading and summing up** | Knowledge, Wiki, Dreams, briefings, While you were away | The fastest model of Writing code's agent              |
| **Quick decisions**  | Workflow `decide` steps, titles, sorting into Needs you rules | The fastest model of Writing code's agent            |
| **Checks and scores**| Gates, Evals scoring, deterministic workflow steps          | **No model.** Shown, not choosable: a command decides it |

Each row is one pick: agent, model, and (where the harness has it) effort. The defaults are written out
in the table on screen, never hidden: the person sees "Claude Code · Sonnet 5.5 (default: fastest
model of your Writing code agent)" and changes it with one click. The last row is there on purpose: it
says, every time someone opens the page, that some jobs have no model.

Overrides, from the most specific down. The first one set wins:

1. The session's own pick (a person chose it in the composer).
2. The workflow step's `runner` and `model`.
3. The Bot's `runner` and `model`, now per job: a Bot can say "write with Codex, review with Claude".
4. The project's picks, if it has any (same table, optional).
5. The purposes table.
6. The first available agent (today's behaviour, now only a last resort).

The code is one function, `pick(purpose, { session?, step?, bot?, project? })`, in a new
`integrations/purposes` (it owns the table, store collection `purposes`, Settings page). Callers that
start sessions today with `runner: target.runner` call `pick('review', …)` instead. `NewSession`
gains `purpose`, the session record keeps `purpose` and `pickedBy` ("Bot", "Workflow step",
"Settings › Who does what"), and the session header shows it: **Sonnet 5.5 · Second opinion · from
Settings**. Anyone can see why a model was used without reading code.

The table travels in share codes by job name: a shared Bot says "reviews with: a different agent", and
the preview warns when the agent it names is not set up here, the way fallback chains do now.

### 5. Fallbacks

- Chains gain `when.purpose`, so "Keeper falls back to Haiku, then Gemini Flash" is one chain.
- A subscription limit is a `rate-limit` with `resetsAt` when the CLI tells us. The chain can say
  **wait for the reset** or **move on**. Moving to another vendor is never the default: it sends your
  code somewhere new, so it is a step a person adds, as today.
- When a session moves harness mid-way (fallback or a person's switch), the new one gets a handoff:
  the plan, the diff so far, and the recent turns within a budget, newest prompt never cut. The
  timeline marks the switch.
- A signed-out harness is one Needs you card, "Codex is signed out: sign in", not a failure in every
  session.

### 6. How it looks to someone who does not code

**Settings › Agents and models** becomes two parts:

1. **Your agents.** One card per harness found: installed or not, signed in as, plan, sandboxed or
   not, models it offers, and **Test**, which runs a one-line read-only turn and shows the answer
   and the time. Not installed: a link to install, nothing else.
2. **Who does what.** The purposes table above, one row per job, each a picker that shows the agent
   and model in plain words, its default, and roughly what it costs (tokens, dollars, or "on your
   plan"). Changing a row says which Bots and workflows it moves.

Elsewhere: the Bot page has **Works with** (per job, showing what it inherits); a workflow step's
model picker shows the inherited value; the session header carries the chip above; Overview's spend
panel groups by job, so "Keeper used 3% of your plan this week" is readable at a glance.

## Plan, smallest slice first

**Phase 1: Who does what, with the agents we have.** Built 2026-12-08 (`integrations/purposes`),
and a Bot's own second opinion since (`Bot.reviewer`). This alone answers "different models for
different purposes".

- `integrations/purposes`: the table, `pick()`, Settings page, the session chip.
- Claude Code honours the session's model (`--model`) and lists models (fastest, balanced,
  strongest). Today it ignores `session.model`.
- Review, Second opinion, Keeper, Wiki, Dreams, Knowledge summaries and `decide` steps call `pick()`.
- `Bot.model` widens to per job; fallback chains gain `when.purpose`.
- Tests: `pick()` order, every caller passes a purpose (a boundary test, not a review comment), and no
  test starts a real model.

**Phase 2: Harnesses you can see.** Built 2026-12-08 (`integrations/harnesses`): detection, sign-in
status and command, turn on, bubblewrap on Linux, ACP resume and model choice, other agents' sign-in
files hidden, Bots kept off agents that cannot be sandboxed. Not yet: running the CLI's sign-in from
the page, Test. Presets and detection, Sign in in a terminal tab, `account()`,
Test, ACP resume and model choice where the agent offers them, bubblewrap for ACP on Linux, login
folders made private.

**Phase 3: Codex native** over `codex app-server`: approvals, resume, plan-aware model list.

**Phase 4: Asks and handoffs.** Asks built 2026-12-09 as `integrations/ask-first`, through the tool-call
hook every runner already asks rather than a new runner event: a person's session asks before
commands or any change, answered in the chat or on Runs with one key, or from Needs you after a
minute; the floor answers first and Bots never ask. Also `integrations/agent-runs` (Runs): every turn
of every harness with live output, cost, time, its own diff, stop and retry from the keyboard. Not
yet: switching harness in a session with a budgeted handoff. Planned: The `ask` event and its answer order, permission modes in plain
words, switching harness in a session with a budgeted handoff, the Claude Agent SDK if the CLI stops
being enough.

## Open choices for Jay

1. **First slice**: the purposes table first (recommended: biggest change in what people can choose,
   no new dependencies), or harness detection and sign-in first.
2. **Second opinion's default**: a different agent from the writer when one is signed in
   (recommended: a real second opinion), or always the same agent's strongest model.
3. **Unsandboxed harnesses**: may a Bot running alone use a harness we cannot confine, or only
   supervised sessions? Recommended: only supervised, until it is sandboxed.
4. **Codex**: native app-server in phase 3 (recommended), or ACP only.

## Sources

- [T3 Code providers](https://www.mintlify.com/pingdotgg/t3code/concepts/providers)
- [A deep dive into T3 Code](https://flaviocopes.com/t3-code)
