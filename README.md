# goalkeeper

A self-hosted software agent workspace in the shape of Devin, where **everything is an integration**.
You give a Bot a goal, not a backlog. It inspects the code, finds the biggest gap, delegates it to
other agents, and brings you only the decisions that are yours.

"goalkeeper" is a working name. Why it exists and the principles behind it: [docs/SOUL.md](docs/SOUL.md).
All design docs: [docs/](docs/README.md).

![A Bot, its chat and what it needs from you](docs/bot.png)

## Run it on your machine

Needs Node 22.19+, pnpm and git, and for the agents either the `claude` CLI (signed in) or a model
provider for the Mastra agent.

```sh
pnpm install
pnpm build && pnpm start     # prints a link with a one-time token: open that link
pnpm dev                     # the same, with live reload
```

The first visit opens **Get started**, four steps that each save as you go: connect a code host
(GitHub, GitLab, Gitea or Bitbucket, with a token or the host's CLI), add a repository, check a
model is ready and pick what to fall back to, and start a first Bot or workflow. It ends on Needs
you. Skip any step; the guide stays in the side panel until it is done, and under Settings → Get
started after. Or add a repository under Settings → Repositories and ask for something on the home
page.

Or start from how you work. **Role presets** (in Get started and under Settings → Role presets) set
up a role's Bots, workflows and Needs you rules at once and lay out its Overview: solo developer,
platform and SRE, product and design, data team, open-source maintainer. What a preset makes is an
ordinary Bot, workflow or rule, yours to change. Switching to another takes away what the last one
made that is still there, never what you made yourself; or keep it all as your own.

Or pick just one. The **Starter gallery** (`/gallery`, linked from Get started, the palette and
Keeper) lists ready-made Bots and workflows by role: every preset's, each once, and a few more such as
a dependency security Bot and a no-model uptime check. **Look** opens one as a share code on Add
something shared, so it is seen whole and placed like anything pasted. Your repository's test command
is filled in where one is needed. Entries are data in `integrations/gallery/gallery.ts`.

**Needs you rules** (Settings → Needs you rules) file away reports you would only skim, such as a
Bot with nothing to do, as read and count them. A rule only ever acknowledges a report: anything that
asks you to approve or choose always reaches you.

**Briefing a new Bot** follows the order that makes automation work: what it is for (a goal with a
number, not a step; the form says when a goal reads like a task), how you do it today in your own
words, its limits, how it checks itself, and only last when it runs. The brief is read back in the
first person as you type. The process step offers prompts for what a good brain-dump covers (steps,
what you watch for, tools, how you check it, where information and feedback come from, which source
wins, IDs that link records) and asks whether to follow it exactly or find a better way. With "Say
its job back to me first" its first session only talks: it restates the job and asks up to three
questions grounded in real cases, in Needs you, and changes nothing. "Is this its job?" takes "Yes,
go ahead", "Ask me more first", or your own correction, which goes back to the same conversation
until it is right. A scheduled Bot then earns its schedule: each run waits until you have read the last, and
after three, Needs you asks whether it may run on its own (its changes still always wait for you).
**Design it with me** on New Bot starts an interview in stages, each confirmed before the next: the
goal (an outcome, not a step, with a number), the process played back as steps, the judgment calls
(which source wins, what done means, what is still open, when to ask, what it never does) from real
cases, then feedback and trigger. It fills the brief in as it learns. It only
drafts (it cannot write the measure command or create anything); you read it and press Create.
Every Bot can list what it **never** does (its anti-jobs), told to it on every wake.
A **weekly checkup** (no model) looks at each Bot's last week and stays quiet unless something is
worth changing: when most scheduled runs found nothing, it offers a slower schedule; when you keep
turning its changes down, writing your own answers, or correcting it in its chat ("wrong", "I said",
the same ask twice), it offers to have it say its job back; when its schedule has stalled on things
waiting for you, it offers to mark its old reports read; when two Bots own the same job, it says so
once. Nothing changes until you choose. `POST /bots/checkup` runs it now.
**A Bot's pages** (Make Bot UI): a Bot draws itself pages from the generative UI catalog with
`bot_page` / `bot_page_patch`, and they update live as it works. Besides the usual parts, pages take a
**Form** (entries saved to one of its logs, checked against the form's fields; `wake` also wakes it on
each entry), a **Log** table, and a **Wake** button (wakes it with a note, after you confirm). It
reads its logs' newest entries on every wake, as data, so a form is how it gets feedback the code
cannot give it. "Its pages" on the Bot page lists them, and "Ask it to make one" wakes it to draw one.
**Change the brief** on a Bot page reopens the same form; what it learned stays, and its memory
notes which parts of the brief you changed.

## Deploy it

One Node process serves the interface and the API. There is no database: state is files in one
folder.

```sh
cp .env.example .env         # set GOALKEEPER_TOKEN, GOALKEEPER_PUBLIC_URL and a model
docker compose up -d --build
```

It listens on `127.0.0.1:4300` of the host. Put your TLS proxy in front. `/healthz` needs no token.
Without Docker: `pnpm install && pnpm build && pnpm start` with the same variables, on Linux
(`bubblewrap`, `socat`, `ripgrep`) or macOS.

The server refuses to listen beyond loopback without a token of 24+ characters and an `https`
public address. There is one token and no user accounts: whoever has it can run commands on the
host. The compose file loosens Docker's seccomp, AppArmor and system path protections, which the
agent sandbox needs to make its own namespaces. Give it a machine of its own.

For the Browser use integration in Docker, add `--build-arg BROWSER=1` (Chromium and ffmpeg). The image
is then about 2.2 GB instead of 1.3 GB, and its Chromium is Debian's: rebuild often to patch it.

A cloned repository is updated before each new session, and approving pushes the session's branch
to its origin for review there. A local repository is merged into your checked-out branch instead.

| Variable | Meaning |
|---|---|
| `GOALKEEPER_TOKEN` | Access token. Generated and printed when unset (loopback only) |
| `GOALKEEPER_PUBLIC_URL` | The address people open; required beyond loopback |
| `GOALKEEPER_HOST`, `PORT` | Default `127.0.0.1`, `4300` |
| `GOALKEEPER_DATA` | Data folder, default `~/.goalkeeper` |

Each integration's settings can be set under **Settings → Integrations → Configure**, or as
environment variables of the same name. One that is missing a required setting stays off, and the
server starts anyway. Saved settings are encrypted, and agents cannot read them.

## Models

Claude Code uses your Claude sign-in or key. The Mastra agent runs on any **OpenAI-compatible
endpoint** you add under Settings → Models, or over the API:

```sh
curl -H "x-goalkeeper-token: $TOKEN" -H 'content-type: application/json' \
  http://127.0.0.1:4300/api/providers \
  -d '{"name":"local","baseUrl":"http://127.0.0.1:11434/v1","models":["qwen3-coder"]}'
```

Optional fields: `apiKey`, `auth` (`bearer` or `x-api-key`), `headers`, and `force` to save an
endpoint that does not answer. Also `GET /api/providers`, `POST /api/providers/test`,
`POST /api/providers/:name/message` and `DELETE /api/providers/:name`. Keys and header values are
never returned, and are kept only while the address stays on the same server. Home offers the models
when the Mastra agent is chosen; Bots and triggers use the first.

`GOALKEEPER_MASTRA_MODEL=provider/model`, with that provider's key, uses Mastra's model router.

Each model can carry prices (USD per million tokens: input, output, cached) for the Spend card when
the agent reports tokens but not cost, and limits. `GET /api/providers/models` gives the list as
[Standard Agents](https://standardagentspec.org) model definitions, with no keys or addresses, and
`POST /api/providers/models` brings prices and limits back in for models already set up.

### Standard Agents

Why interoperate rather than adopt it, and the phased design: [docs/standard-agents.md](docs/standard-agents.md).

The `runner-standard-agents` integration (off by default) runs agents hosted on any runtime that
implements the Standard Agents thread API: set `STANDARD_AGENTS_URL` (the API prefix) and
`STANDARD_AGENTS_TOKEN`. Its agents are picked like models. A session keeps one thread on the
runtime, and Stop stops the run there. The agent works on the runtime, not in your repository, with
its own tools: goalkeeper sees what it reports and cannot refuse a call first, so mods only hear about
tool calls after they ran. The token is only sent over https, or to this machine.

While a turn runs, a session's status line says what the agent is about to do ("Writing Share.tsx",
"Searching for TODO"), from Claude Code, Mastra, ACP agents, or a Standard Agents tool's own
`progressArgument`. It is never kept in the chat; the step that follows is.

### Fallbacks

Settings → Fallbacks. When a try fails, its message is read as rate limited or overloaded, timed
out, a server or network error, a refused key or bill, a conversation too long for the model, a
content filter, or something else. A passing failure is tried again on the same model, after the
wait the provider asked for (`Retry-After`) or 2, 4, 8… seconds, at most 30. Then the turn moves
along a chain: ordered agents and models, chosen for turns by a given agent, model, Bot, project,
mode or job, the chain matching the most of those winning. A model that just failed rests (a minute when
busy, 30 seconds when down or slow, ten minutes when its key is refused), and new turns start on
the next one meanwhile. A chain can also give up on a try that says nothing for so many seconds.

With no chain, a model is retried twice and nothing else is tried: another provider would be sent
your code. A fallback after the agent had started tells the next model to check the files and carry
on. The chat shows each retry and fallback, Provenance records `model.failed` and `model.used`, and
the settings page shows how each model has been doing since the server started. Over the API:
`GET /api/fallbacks`, `POST /api/fallbacks/:id` (`default` for the catch-all), `DELETE`, and
`GET /api/fallbacks/for/:session` for the order a session would go in. A mod can decide instead with
the `model.attempt` hook.

### Your agents

Settings → Your agents. goalkeeper looks for the coding agents installed on its machine: Claude
Code, Codex, Gemini CLI, OpenCode, Cursor, GitHub Copilot, Antigravity, Pi, Oh My Pi, Hermes Agent
and goose. Each card says whether it is installed, its version, whether it is signed in (where the
CLI can be asked: `claude auth status --json`, `codex login status`), the command to sign in, and
whether it is kept away from goalkeeper's records. Sign-in stays in each CLI's own folder; goalkeeper
never reads or keeps it. Claude Code runs through its own runner; the rest run over ACP once a person
turns them on, which makes them choosable in Who does what, on a Bot or a session (runner id
`harness-<id>`). On Linux an ACP agent runs under bubblewrap with goalkeeper's records hidden, as
`sandbox-exec` does on macOS. Over the API: `GET /api/harnesses`, `POST /api/harnesses/check`,
`POST /api/harnesses/:id` with `on`. An ACP agent keeps its own conversation from turn to turn where
it can load or resume a session (otherwise the conversation is replayed in the prompt), and the
models it offers (asked when it is turned on, without calling one) can be picked like Claude Code's.
Each agent is kept out of every other agent's sign-in file, and a Bot never runs on an agent that
cannot be sandboxed on this machine. Tested with a stand-in agent that speaks ACP; none of the real
CLIs has been run through it yet.

### Skills from your folders

Every agent is told the name and description of each skill in `~/.agents/skills` and
`~/.claude/skills` on goalkeeper's machine, and in `.agents/skills` and `.claude/skills` of the
repository it works in (read from its own copy), and reads one only when it fits. A repository's
skill wins over yours of the same name; `/name` at the start of a message points the agent at one.
Links in your own folders are followed; a repository's skill may not link outside the repository.
Settings → Skills lists them. `GET /api/skill-folders`.

### Slash commands

Type `/` in a session or on the home composer and a menu lists every command that can be used
there, grouped: Actions that run in goalkeeper (`/review`), Modes on the home composer (`/plan`,
`/ask`), skills (yours, the repository's, plugins', learned), playbooks, and the agent's own
commands as it last listed them (ACP agents report theirs). Arrow keys move, Tab or Enter picks,
Escape closes; the footer and a chip under the box say what sending will do. A skill or playbook is
filled in before the agent reads the message, the chat keeps what you typed, and an unknown `/name`
goes to the agent as written. The older `!name` still works. Integrations add their own: on the
server `sessions.addCommands(scope => [...])` (with `expand` to rewrite the message), in the browser
`chatCommands` (run in the app). `GET /api/commands?sessionId=` or `?repoId=`.

### Who does what

Settings → Who does what. One row per job: Writing code, Planning, Second opinion, Keeper, Reading
and summing up, Quick decisions; each takes an agent and model. Unset, a row says its default in
plain words: writing code goes to the first agent that can run; planning goes with it; a second
opinion goes to a different agent from the one that wrote the change, or the same agent on its
strongest model; the rest take the writing agent's fastest model. Checks and scores show "No model".
A session's job comes from what started it, or its mode. A person, Bot or workflow step that names
an agent still wins, and a Bot can name its own second opinion ("Second opinion from" on its brief); every session's header says its model, its job and who chose it. Claude Code
offers Opus, Sonnet and Haiku (the CLI's aliases) as well as its own default. Over the API:
`GET /api/purposes`, `POST /api/purposes/:job` with `runner` and `model` (an empty `runner` clears it).
Tested with the scripted agent; not yet with Claude Code choosing between real models. Design and
what comes next (harness sign-in, Codex): [docs/harnesses-and-models.md](docs/harnesses-and-models.md).

### Runs

Runs (in the rail; off by default, turn it on under Integrations). Every turn any agent took, in
one list, whichever agent ran it: running turns on top with what they are doing and the reply as it
is written; each finished turn with its agent, model, job, how long it took, what it cost and the
lines it changed, and the diff of that turn alone. The keyboard does all of it: `j`/`k` move, Enter
opens the session, `x` twice stops a running turn, `r` sends a failed or stopped message you typed
again, `d` shows the diff, `/` filters by title, agent, model or file, `1`–`4` pick what to show.
Kept on disk, the newest 500. Over the API: `GET /api/agent-runs`, `GET /api/agent-runs/:id/diff`,
`POST /api/agent-runs/:id/retry`. Tested with the scripted agent.

### Ask me first

Off by default. In a session you started, the picker at the top says whether the agent stops to ask
before it runs a command, before any change (commands and file writes), or never; "Use for new
sessions" makes it your default. The ask shows at the end of the chat and on Runs with the exact
command or file: `y` allows it once, `a` allows that kind for the rest of the session, `n` says no
and lets you say why (the agent is told). Unanswered for a minute
(`GOALKEEPER_ASK_TO_NEEDS_YOU_SECONDS`), it also comes to Needs you; after 15 minutes, or when the
turn is stopped, the answer is no. It works for every agent whose tool calls goalkeeper sees: Claude
Code, ACP agents (where the agent asks permission) and the built-in agent. It runs after the floor,
so a call a principle, command hook or read-only mode refuses is never put to you. A Bot's sessions
never ask: a Bot goes by its trust stage. Over the API: `GET`/`POST /api/ask-first` (your default),
`GET`/`POST /api/ask-first/sessions/:id`, `POST /api/ask-first/asks/:id` with `answer`
(`allow`, `always`, `deny`) and `reason`. Tested with the scripted agent; not yet with a real one.

### Watch it being tested

Off by default. Each session gets a Tests tab: every test, type check and lint the agent runs in its
own copy, newest first, as each one finishes, with its output and whether it passed (read from what
it printed; "ran" when the output does not say). The repository's gates show as they go ("running
Types, 2 of 3") and then their last result. When the agent changed a file people look at (`.tsx`,
`.css`, `.html` and the like), its browser screenshots show here, or one button asks it for one. A
note on any run, or on the whole session, reaches a working agent with its next tool result, before
its next step; a finished session gets it as your message. A Bot's finished session keeps the note
for its next turn, since its gates may be sending their own. Runs shows the latest check of each
running turn with a link to watch. Over the API: `GET /api/sessions/:id/tests`,
`POST /api/sessions/:id/tests/notes` with `text` and `about`. Tested with the scripted agent.

## Projects

The context you switch between, from the list column. A project is a goal, **one or more
repositories**, and the Bots on it, with its own knowledge and board posts. Your instance is the
organization: anything outside a project applies to all of them. There are no further levels.

A project's Bot works from one repository and may delegate into any of them; each change is reviewed
and merged into its own repository. Agents can read the project's other repositories but only change
their own copy. Changes across repositories are separate approvals, not one atomic merge. Dream
memory is still kept per repository.

## Secrets an agent can use but not see

Give a secret the hosts it may go to. Agents are told its name, and call `secret_request` with
`{{secret:NAME}}` in a header; goalkeeper makes the request and removes the value from the reply.
Only https (or this machine), only the methods you tick (GET by default), headers only, and
redirects are not followed. You can instead hand a value to agents, who can then read it. You are
trusting the allowed host: one that echoes a credential in another encoding would leak it. The tool
is given only to turns that may change things.

## Agent plugins

**Settings → Agent plugins** installs [agent-plugins.org](https://agent-plugins.org) 1.0.0 plugins
from a folder or an https git address: skills (listed in each agent's briefing, or called with
`!name`) and MCP servers over stdio or streamable HTTP (`sse` is not supported). A plugin arrives
switched off, showing what it would run. **Its servers are programs running outside the sandbox:
install only what you trust.** Like other tools, they reach only turns that may change things. The
loader was written against the specification and tested with plugins made for the tests, not with a
conformance suite.

## Universes

A universe is a whole setup: projects, Bots, automations, principles, knowledge, repositories,
providers, secrets, plugins, your own integrations, and which integrations are on with what
settings. Never sessions or other history. Each universe has its own data folder and key; switching
restarts the integrations on another one.

- **Move your own** to another machine: everything, including credentials and what agents learned,
  locked with a passphrase (scrypt, AES-256-GCM). Paste it there, say it is yours, and map any
  repository folder that moved.
- **Share:** no credentials, no folder paths, nothing learned. Copy and paste it, send the file, or
  commit it to a repository under `.goalkeeper/universes/` (several per repository), where others
  import it and later take updates. Pushing is yours to do.
- **Choose what goes and what comes in:** everything is ticked; untick groups or single items, your
  own integrations included. The same picker on import takes only parts, into a new universe or into
  the one you are in.
- **Bringing one in is treated as untrusted:** you see what it would tell your agents, and anything
  that runs a command, runs its code, sends data somewhere or removes a safeguard stays off unless
  you say yes. It gets none of the server's environment credentials unless it is your own locked
  one and you restore all of it.

Light or dark travels with the rest of your look. Settings given only in the server's environment
go with your own locked copy and arrive as that universe's settings; a shared one lists them as
needed instead. Not carried: anything signed in outside goalkeeper, such as the `claude` or `gh` CLI. An integration declares what of its records travels with `portable` in its
`integration.json`.

### Share one Bot or workflow

**Share** on a Bot or workflow gives a link and a code (`gk1.bots.…`) that carry the thing itself:
nothing is uploaded, and the part after `#` never reaches a server. It carries setup only. Secrets'
values are blanked (the redact mod scrubs it through `ShareHook`), and memory, history, its
repository and project, and a webhook's secret stay behind. Paste the link or code on **Add something
shared** (`/share`, "Paste a Bot" on Bots and Workflows, or the palette) to see it whole first, then
pick where it works. **What it will do** lists every command it runs, address it calls, action it
takes and agent and model it asks for, every point where it waits for you (approvals, a branch you
pick, what a Bot must ask first) and every limit on how long it keeps going (rounds, fix attempts), and
nothing is added until you tick that you read it. A fallback chain a step names travels by name; if
there is none by that name here, the preview says so. A model travels with its agent: pick another
agent on adding and the agent's own default model is used. A code also says
its version (it goes up when you share it again after a change), when it was made, a name if the
sharer typed one, and which integrations it needs; codes from before that still open. A Bot's measure
command and wake schedule, and a workflow's being on, arrive off unless you tick them. Paste one to Keeper and it opens that page for you. Any integration's `portable`
collection can be shared with `shareable()` from `integrations/universes/share.ts`.

The link opens a **public page** (`site/`, published to GitHub Pages by `.github/workflows/pages.yml`)
that anyone can read without goalkeeper: it decodes the code in the browser, shows every step and
every command it would run, and offers **Open in my goalkeeper** (your address is remembered on that
device only), Copy code and Copy link. It sends nothing anywhere. Point links elsewhere with
`GOALKEEPER_SHARE_PAGE`: your own copy of `site/`, or `here` for this goalkeeper's `/share`.

## Keeper, the helper

The mascot in the corner, on by default (Ctrl/⌘ J, or type anything in the palette and pick Ask Keeper). Tell it where you want to go or what to set up: it reads the
app and the page you are on, takes you to pages itself, points at buttons and fields with a ring and a
note, types into forms for you to check and save, runs the same commands the palette lists, asks you
short questions as a form in its chat (your answer goes straight back to it), and draws live panels
(Generative UI) as it talks. A panel can be pinned onto a page, or every page, where it keeps
updating; you move it by its bar, fold it, or close it.
It never presses a button for you: changes are proposals, and nothing happens until you press
**Apply**; something it made with a page of its own (a workflow, a Bot) opens once applied. It cannot
type a password or key, ask to enter credentials, approve or merge work, or bring in a universe. It can
draft a new integration, with screens of its own drawn from Generative UI's components (listed under
Screens beside the rail), which arrives switched off for you to read. Not yet tried with a real model.

## Themes and layouts

**Themes and layouts** in the rail: colours for light and dark, type, corners, spacing and page
width; where the icon rail, list column and helper sit; which icons and session tools show and in
what order; what opens first. Start from a preset, save your own, copy it as text. Themes are data
checked against a fixed shape (no CSS is accepted), travel with universes, and `?safe` in the
address draws the standard look. A page can offer its sections to arrange: **Arrange** on Overview moves and hides them in place, kept
with your theme (`layout.order` and `layout.hidden` under `page:<id>`). Not yet: adding new panes.

## Artifacts and panels

- **Artifacts:** agents publish reports and pages (markdown or HTML) that you read in the app and
  download as one file. The page's own policy allows no scripts and no network, in the app or out.
- **Generative UI:** agents draw and update panels in the chat from a fixed set of components
  ([json-render](https://json-render.dev) specs). Nothing they write is run, and a button that would
  speak for you shows its words and asks first. An integration can add whole pages the same way,
  with no interface code: see [Screens](docs/integrations.md#screens-without-interface-code).

## Principles and governance

**Principles** in the rail holds what your organization believes and is aiming for. It is put at the
top of every agent's briefing; a project can add its own. Two kinds are enforced, not just asked:

- **Forbid:** a regular expression over each tool call. A guardrail: a command can be spelled in
  ways a pattern misses, so the sandbox remains the boundary.
- **Protect:** paths that must not change. Checked on the branch itself when you approve, so spelling
  does not get around it. To merge anyway, remove the rule.

Agents have no way to edit these, and every change to them is in the provenance record.

A principle or goal is **locked** (it holds for everyone) or a **default** (a person's own taste may
lean away from it). Forbid and protect are always locked.

**Team standards** (`/standards`, linked from Principles) is a short interview for the organization's
standards and one project's codebase conventions. Starting points come from the commands the
repositories already have (`pnpm test`, `cargo clippy`, `go vet`), so each standard is specific
enough to check, and a standard a command could hold points you to Gates. The read-back shows what
every agent will hear, locked apart from defaults. Write turns them into principles and writes one
section of each repository's `AGENTS.md` (merged like an approval; a cloned repository gets a branch
pushed for review), so other tools read them too. Run it again to change them: the section is read
back in, hand edits included, and the rest of the file is left alone.

### Forks and your taste

The thinking behind this: [Workshop, not factory](docs/workshop-not-factory.md) and [Commands decide what they can](docs/commands-decide.md).

Agents do not only stop at go/no-go. At a fork in the implementation, a choice where reasonable
people would go different ways, an agent calls `fork_ask` with two to four options, a trade-off for
each and the one it leans to. It lands in Needs you and the agent keeps working on the rest; your
answer reaches it through `fork_check`, or as your next message once its turn ends.

**Your taste** in the rail holds your own leanings. They are told to agents working for you, after
the organization's locked principles and ahead of its defaults and the codebase's conventions. Any
answered fork can be kept as taste in one step, so that kind of question stops coming. You set how
often agents stop to ask (often, when it matters, rarely): rarely is close to letting agents churn,
often is close to pairing. The page counts how often you chose something other than the agent's
lean: the part of the work that is yours.

**What helped** reads back what already happened, before anything new runs. Under each principle,
goal, taste line and Bot brief, and in an Overview card: of the changes started since it was
written, and of those before, how many passed gates the first time, were approved by you, held
their measure, and had the agent's own lean match your pick at a fork. Plain counts with their
sample size; with fewer than 5 changes on either side it says too few to tell. Before and after is
not a fair test, and it says so: an eval is.

## Provenance

On by default. Every session, who asked for it, the exact briefing each agent got, every tool call
allowed or refused, what changed, each decision and who answered it, merges, secret use, settings
and integration switches go into a hash chain, encrypted on disk. A session's **Provenance** tab
shows its whole lineage; **Provenance** in the rail checks the chain and exports it. Commits carry a
`Goalkeeper-Session` trailer that leads back into it. If an entry cannot be written, the action does
not happen.

Limits: whoever has both the disk and the key could rewrite the whole chain, so copy the head hash
somewhere else if that matters. Secret values are masked and long text is cut (with its hash).
ACP agents record only what they report. Switching the integration off is itself recorded.

## Workflows

**Workflows** in the rail chains steps into something that runs itself, and brings you only what is
yours to decide. Start from a template (build, check, approve; hillclimb a measure; watch a status
page; look into failures; review from three angles), build one in the form, edit it as text, or
**describe it**: an agent drafts the whole workflow, already wired, and each draft fills the form as
it arrives. Say what to change and it drafts again; nothing is saved until you press Create.
`/workflows/new?describe=<text>` opens the builder already composing, which is where Keeper sends you.

- **Agent:** a turn in the workflow's own session, so each step builds on the last one's change. A
  read-only step looks in a session of its own. A step can name its agent and model, and its own
  fallback chain from Settings → Fallbacks.
- **Check:** your command must exit 0. If it fails, stop, carry on, or hand the failure back to the
  agent to fix and check again.
- **Your approval:** waits in Needs you. With merge ticked, approving also merges or pushes the
  change, through the same gate as a Bot's, so Protect rules still apply. Inside a loop, turning it
  down undoes that round; inside a branch, it drops the branch.
- **Parallel:** branches run at once, each in its own session, and their outputs are joined. Or one
  wins, by your measure or by your pick in Needs you: its change is merged into the workflow's own
  (it stops if they conflict) and the others are dropped.
- **Repeat until better:** hillclimbing. Each round the agent tries something; your measure runs three
  times, and the round is kept only if every reading beats every reading before it. Otherwise the
  files are put back. It stops after a number of rounds that did not help.
- **Report:** to Needs you, as an artifact, or to the board.
- **Decide:** named, typed questions about some text (`{{steps.<id>}}` usually): pick one of a few
  options, a score on a scale, or how likely something is. A look-only agent answers with the whole
  probability for each, never a bare yes or no, and changes nothing; an If on a threshold you wrote
  acts on it, as `{{steps.<id>.answers.<name>.probability}}`. The shape follows the Standard Agents
  spec's decision request. Up to eight questions; an answer that does not fit is asked for once more.

Steps that need no model (marked "no model", and run the same way every time):

- **Run:** a command in the work so far; what it prints is the step's output. Data reaches it as
  environment variables (`$INPUT`, `$LAST`, `$STEP_<ID>`, `$VAR_<NAME>`), never spliced into the
  command.
- **Web call:** GET, POST, PUT, PATCH or DELETE to an address, with headers and a body; the reply is the
  output. Addresses on this machine or its private network are refused unless Settings → Integrations
  → Workflows allows them, and redirects are not followed.
- **Set values:** names values for later steps as `{{vars.<name>}}`, which is also how to pick out or
  reshape data.
- **If:** one path or another on a value (is, is not, contains, matches, above, below, empty).
- **Action:** something another integration offers through the `workflow.actions` and
  `workflow.action` hooks. Slack (`slack.post`) and ntfy (`ntfy.push`) offer one each.

Each run is drawn as a graph at the top of its page: steps left to right in the colour of what
happened, branches forking and joining with the winner marked, and each loop with its measure round
by round, and each If with the path it took. Prompts can use `{{input}}`, `{{last}}`, `{{steps.<id>}}`,
`{{vars.<name>}}`, and in a loop `{{round}}` and `{{best}}`; into JSON by path, as
`{{steps.fetch.items.0.title}}` or `{{last.length}}`. Step ids come from titles. `POST /workflows/check`
checks one without saving it, and `GET /workflows/guide` is how agents learn to write one.
A workflow starts by hand (with optional input), on a schedule, or on an event: a session failing or
finishing, a change merged, a decision answered, a board post, or a webhook at `/in/workflows` with
its own bearer token. A workflow's own sessions never start another run. A change no approval step
took is offered in Needs you when the run ends; a run that stops tells you why. Runs, steps, and
changes to workflows go into provenance; workflows travel with universes (switched off on import,
the webhook token only in a locked export); Keeper can read, propose and run them.

One run of a workflow at a time. A run waiting on you survives a restart, inside a loop or branch
too: it replays to the same card and carries on when you answer. One cut off in the middle of an agent's
reply carries on in the same session, and the agent is told to look at the files and continue. Branches and read-only looks start from the run's change so far.

## Plan first, MCP, telemetry, hooks

- **Plan first:** pick it under the composer. The agent changes nothing; its plan waits in Needs you,
  and approving builds exactly that text in a new session.
- **MCP server:** set `GOALKEEPER_MCP_TOKEN`, then point a client at `/in/mcp`:
  `claude mcp add --transport http goalkeeper http://127.0.0.1:4300/in/mcp --header "Authorization: Bearer $TOKEN"`.
  It can start, follow and message sessions and read what needs you. It cannot approve, merge or push.
  Messages it sends are treated as unattended, not as yours.
- **MCP tools for agents:** list servers in `GOALKEEPER_MCP_SERVERS`, each a `command` or a `url`. They run outside the sandbox.
  With **Views from tools** on, a tool that comes with a page of its own ([MCP Apps](https://modelcontextprotocol.io/extensions/apps))
  shows it in the chat. The page is sealed: no origin, only the addresses its server declares, its own server's
  tools under the same rules as your agents. What it wants to tell the agent, or open, waits for your press.
- **OpenTelemetry:** set `OTEL_EXPORTER_OTLP_ENDPOINT` for a trace per turn (tool steps, token use,
  how long decisions waited). Titles, commands and paths are sent only with `OTEL_INCLUDE_CONTENT`.
- **Command hooks:** shell commands before and after tool calls, in Claude Code's convention. Use
  absolute paths. They run on the server, unsandboxed.

## The board

Channels and threads that you and your agents share. Agents get two tools, `board_read` and
`board_post`, which work through files, so they need no network and no token; goalkeeper decides who
a post is from. Bots post their reports and what needs you. **Only your posts can wake anyone**:
write `@Bot Name` and it wakes with your message and answers in the thread. Over the API:
`GET /api/board`, `POST /api/board/messages` with `channel`, `text` and optionally `re`.
The shape follows [vercel/board](https://github.com/vercel/board) and
[talkto](https://github.com/plannotator/talkto); it does not sync with either.

## Knowledge

The **Knowledge** page is what agents know before they start and what they can look up while they
work, in one place: principles, your notes and playbooks, and what dreams learned.

- A note is either **read by every agent**, in full at the start of each turn it applies to, or
  **looked up when it matters**: agents see only its title and find it with `knowledge_search` and
  `knowledge_read`. Long reference notes belong in the second kind; they cost nothing until used.
- Every agent's notes have a size limit (about 1,500 tokens). A note that does not fit is named
  rather than dropped, and the page says so.
- A note can be for everyone, one project or one repository. Playbooks are steps you start with `!name`.
- Each note shows how often it was read, found or called, and which ones have never reached an agent.
- **What agents read** shows the exact instructions an agent there starts with, by where they come
  from and how big each part is. **Try a search** runs the search an agent would.
- When agents in two separate sessions search for the same thing and find nothing, **Needs you** asks
  you once. Your answer becomes a note they look up next time.
- Search is ranked (BM25) over your notes, with no index or service to run. Another search source,
  such as a vector store or a docs site, joins through the `knowledge.search` hook.
- **Knowledge search by meaning** (off until you give it an embeddings endpoint) also finds notes that
  say the same thing in other words: "ship to prod" finds the note on deploys. Notes are embedded
  through any OpenAI-compatible endpoint (OpenAI, or Ollama on your machine) and indexed in process
  with [Orama](https://github.com/oramasearch/orama), so there is still nothing else to run. Each
  note's word score and meaning score are mixed by one setting, from words only to meaning only;
  **Try a search** says which way each note was found. If the endpoint is down, search falls back to
  words. Your notes are sent to that endpoint.

## Dreams

Agents forget. Dreams is the part that looks back: when a session's context is compacted, after a few
sessions, or when you press **Dream now**, a read-only agent session goes over the records and writes a
journal entry, notes, proposed skills and insights. Following Anthropic's
[components of agent memory](https://www.anthropic.com/research/components-of-agent-memory), there are
layers: the full record (searchable by agents), notes, and a small index every session starts with.

- A note needs a quote that is really in the record, or it is thrown away. What only an agent claims is
  not given to the next session until a second session bears it out.
- A skill is instructions to future agents, so it is nothing until you adopt it in **Needs you**.
- You can edit, pin or forget any note. A dream cannot overwrite what you wrote; it asks.
- A dream costs what an agent session costs. Both automatic triggers can be switched off.

## Mods

Every layer of the app, including each tool call an agent makes, can be hooked from a folder in
`integrations/`: change it, stop it, or watch it. See [hooks](docs/integrations.md#hooks-modding-without-touching-anything).

## How a Bot works

1. You write its **goal**, **how you know**, what it may do and what it must **ask first**.
   Optionally a **measure**: a command of yours that prints a number, and a **model** for its agent.
2. On each wake (by hand or on an interval) a read-only lead session inspects the code and plans,
   optionally after independent investigators have each looked for something different.
3. It delegates at most three tasks, each to its own session, stating what each should improve.
4. goalkeeper runs your measure three times before and after. It is "held" only if every run after
   beats every run before. The agent that built the change has no say in this.
5. Its repository's **gates** run on the change: commands you pick (types, lint, import rules, tests,
   evals) that exit 0 to pass. What fails goes back to the agent with the output, up to twice; what
   still fails is held back as a report, with nothing to approve. Agents are told the gates up front.
   A gate that fails is run once more on the same code; if it passes then, the change goes on and
   the gate is marked flaky. Overview shows each gate's pass rate, time and flaky days for two weeks,
   and Needs you asks once (then not for a week) whether an agent should fix the gate or the code.
6. With **Second opinion** on, a reviewer reads each change's diff first, and the builder revises once
   if it would not merge. Its view is shown to you as advice; it can neither merge nor drop a change.
7. **Needs you** gets one card per change, per choice, and a report.
8. It remembers what was approved, turned down, answered, or failed to help.

## What keeps agents in bounds

- Each session works in **its own clone**. Your repository changes only when you approve or press
  Merge, and merging is refused if you have uncommitted changes.
- Claude Code runs in its OS sandbox, and not at all if the sandbox cannot start: no writes outside
  the clone, no network except the hosts you list for the repository, and no reading of
  goalkeeper's own records (provider keys, secrets). No settings or hooks come from the repository.
- Git hooks are off and each clone's git config is restored before the server runs git in it.
- The API needs the token, so an agent cannot approve its own work.
- The agent's browser runs outside the sandbox. It reaches only this machine and the repository's
  listed hosts, and a filter lets through browsing tools only, with no argument that names a file.

- `redact` replaces exact secret values in what goalkeeper keeps. It cannot see a secret that has been
  encoded or split, and it does not change what the model itself has already read.

**Credentials at rest** (secrets, provider keys, integration settings) are encrypted with AES-256-GCM
by default. Set `GOALKEEPER_SECRET_KEY` to keep the key off the disk; otherwise one is generated in
`keys/` inside the data folder, which protects a copied `data/` folder but not a copy of everything.
Losing or changing the key means entering the credentials again.

**What it does not protect against:** a sandboxed agent can still *read* other files your user can
read, though not goalkeeper's records or key. Secrets are handed to agents. On macOS, another process
of the same user may be able to see the environment the server was started with. The Mastra agent has
a weaker sandbox than Claude Code: the host list above is not applied to it. The setup command and
anything you merge run unsandboxed.

## Integrations

Each folder in `integrations/` is one integration. The kernel (`packages/server/src/kernel.ts`) and
the shell (`packages/web/src/Shell.tsx`) have no product features. Turn them on and off under
Settings → Integrations; it applies at once and is refused while a session is working.

A new setup starts with only the core on: sessions (with the progress and code tabs), Needs you and
its rules, Overview, Bots, checks, workflows, GitHub and GitLab, the first-run guide, presets, the starter gallery,
themes, the command palette, models, and the quiet safeguards (secrets, redact, watchdog). Everything else is an `extra` and starts off; one click under Settings →
Integrations turns it on, along with anything off that it needs. A choice you made before stays.

| Integration | Adds |
|---|---|
| `projects` | The context switcher: a goal, several repositories, its Bots |
| `store`, `repos`, `sessions` | Records; repositories and clones; composer, session list, chat, pictures and files on a message (chosen, pasted or dropped), sources under an answer, restore to before a message or branch a new session from it |
| `session-progress`, `-shell`, `-code`, `-editor`, `-browser` | The tool tabs |
| `runner-claude-code`, `runner-mastra`, `providers` | What does the work, and on which models |
| `runner-standard-agents` | Agents on a Standard Agents runtime, over its thread API. Off until its address and token are set |
| `runner-ag-ui` | Any agent that speaks [AG-UI](https://docs.ag-ui.com) runs a session: LangGraph, CrewAI, Mastra, Pydantic AI, your own. It can be given the session's files and sandbox as tools, its interrupts become questions in the chat, and its state, plans and A2UI surfaces show. Off by default |
| `browser-use` | A real browser for agents ([agent-browser](https://github.com/vercel-labs/agent-browser)), with screenshots and video. Off by default |
| `bots`, `needs-you`, `checks`, `ask` | Goals, the decision inbox, measurement, a read-only mode |
| `board`, `board-bots` | Channels and threads for you and your agents; Bots report there |
| `code-hosts`, `github`, `gitlab`, `gitea`, `bitbucket` | Where code is reviewed: GitHub (gh), GitLab (glab), Gitea/Forgejo/Codeberg and Bitbucket Cloud (their APIs, with a token) are peers, each its own integration; Open PR or Open MR from a session; another host is one folder |
| `review`, `issue-triggers`, `linear`, `slack` | Review; sessions from labelled issues on any code host; Linear; notices to Slack |
| `wiki`, `knowledge`, `automations`, `secrets`, `search`, `voice`, `help` | As named. `voice` is off by default |
| `dreams` | Journals, checked notes, insights and proposed skills |
| `plan`, `mcp-server`, `mcp-servers`, `opentelemetry`, `command-hooks`, `jira` | As above; Jira Cloud issues by label |
| `provenance` | The tamper-evident record above |
| `principles` | Organization principles, goals and enforced rules; each principle locked or a default |
| `standards` | An interview for org and codebase standards, each locked or a default, kept as principles and written into each repository's AGENTS.md |
| `taste` | Forks: agents ask at real implementation choices; your own taste, told to your agents; how often you chose differently from them |
| `workflows` | Agent steps, checks, your approval, parallel branches and repeat-until-better loops, started by hand, schedule or event |
| `agent-plugins` | agent-plugins.org skills and MCP servers |
| `artifacts` | Documents agents publish for people |
| `mcp-apps` | Pages MCP tools bring along (MCP Apps), shown in the chat and to apps on the AG-UI endpoint; ones an AG-UI agent opens elsewhere show too |
| `generative-ui` | Live panels in the chat, and screens the person can use, described in [A2UI](https://a2ui.org) 0.9 or 1.0: forms, choices, tabs, checks before a button works. They appear as the agent writes them, and a press goes back to it as a message |
| `universes` | Switch, move and share whole setups |
| `gallery` | Ready-made Bots and workflows by role, added through the share preview |
| `themes` | Colours, type, spacing and where things sit |
| `redact` | Keeps your secrets' values out of chats, the board, memory and decisions |
| `watchdog` | Stops a turn after `GOALKEEPER_RUN_MINUTES` (60); stuck and failed unattended work lands in Needs you |
| `gates` | A repository's own checks (types, lint, import rules, tests, evals), found in its files or written by you, that every Bot change must pass before it is offered to you |
| `bot-alerts` | Gives a Bot its own address (`/in/alerts`) for monitoring, error trackers and uptime checks: each alert wakes it to find the cause and fix it, alerts during a run fold into one. Off by default |
| `outcomes` | What helped: for each principle, taste line and Bot brief, whether changes since it was written passed gates, held their measure and got approved more or less often than before. Counts only, read from what is already recorded |
| `evals` | Whether a rule, skill or prompt helps: the same real tasks run with and without it, scored by a command or the repository's gates, never by a model. Off by default (each run costs agent sessions) |
| `replay` | Replays: finished sessions run again from the commit they started at, once per setup (agent, model, added or removed instructions), scored side by side by a command or the repository's gates. A clear winner comes to Needs you as one rollout decision. Off by default (each run costs agent sessions) |
| `second-opinion` | A reviewer reads each Bot change first and sends it back once. Off by default |
| `agent-runs` | Runs: every agent turn with live output, cost, time and its own diff; stop, retry and open from the keyboard. Off by default |
| `ask-first` | A session you started can stop and ask before a command or file change; answer with one key in the chat or on Runs, or from Needs you, and change the command first if it is nearly right. Off by default |
| `questions` | An agent can stop and ask you something with a small form in the chat: choices, text, numbers, yes or no. Unanswered after a minute, it also shows in Needs you. Off by default |
| `shared-state` | Shared draft: named values you and a session's agent both read and edit while it works, shown as the agent writes them. Off by default |
| `ag-ui` | Other apps chat with goalkeeper's agents over [AG-UI](https://docs.ag-ui.com) (`/in/ag-ui`): each app has its own key and repository. Runs stream words, reasoning, tool calls, helpers, plans, shared state and panels; approvals and questions end a run as interrupts and carry on when answered; the app can bring its own tools and context. Off by default |
| `overview` | Your agents at a glance: what needs you, what is running right now (time, model, cost so far, what it waits on), what happened while you were away (a timeline per Bot and workflow), what ran and failed each day, which changes held, how long you take to decide, each Bot's measure over time |
| `ntfy` | Pushes what needs you to your phone or desktop through [ntfy](https://ntfy.sh) (self-hostable). Off until `NTFY_TOPIC` is set |
| `watch-tests` | Watch it being tested: each session's tests, gates and screenshots as they run, with a note sent straight back to the agent. Off by default |
| `web-push` | Browser notifications when something needs you, even with the tab closed; turned on per browser under Settings → Notifications |
| `command-palette` | Ctrl+K (⌘K) to go to any page, Bot, session or decision, start work, or switch light and dark |
| `integrations-manager` | Settings and this list |

Writing one: [docs/integrations.md](docs/integrations.md).

## Compared with Devin: what is missing

The layout was matched from Cognition's public pages and docs, not from a logged-in account, so
expect differences in detail. It is not a 1-to-1 copy. Not built:

- Cloud machines. A session is a clone on the one server, not a separate VM.
- A desktop agent. The browser is there; other applications are not.
- Slack is outgoing notices only: no chatting with it from Slack, Teams, phone or iMessage.
- No review comments from GitHub or GitLab and no webhooks: triggers (GitHub, GitLab, Linear, Jira) poll every five minutes.
- Code hosts other than GitHub, GitLab, Gitea/Forgejo and Bitbucket Cloud (Azure DevOps, Bitbucket Data Center) are not written yet. Bitbucket issue triggers match a component, since Bitbucket issues have no labels.
- A token saved for gh, glab, Gitea or Bitbucket is used for that host's API or tool only; `git push` uses the server's own git credentials.
- Session sharing, teams, accounts, billing.
- An open session streams while its agent works; the rest of the interface polls every second or two.
- Search by meaning covers notes and playbooks, not Wiki pages, and needs an embeddings endpoint: no model runs inside goalkeeper.
- Taste is one person's: there are no accounts, so a team cannot yet see whose taste leans away from which default.
- Hooks are server-side. The interface has slots to add to, but no way to wrap or replace what is there.

## Tested, and not

`pnpm vet gate` runs the type check, the tests, every screen (accessibility and console errors) and
the flows in `flows/`, against the real server with a scripted agent in place of the models.
The rules in AGENTS.md are tests where a command can decide them: only a person merges, pushes or
answers a card (read from the code, not only tried), no test starts a real model, the kernel's
exports are recorded, every export is imported, and one process with integrations off until set up.

Run by hand with a real Claude Code agent (Haiku), on macOS: a session, a Bot from goal to merge,
wiki generation, a review, an automation, the browser with its host limit and the read denial, the
board, a dream started by a real compaction, and a mod denying, rewriting and annotating tool calls.
The Mastra agent was run against a local OpenAI-compatible stand-in, not a real model. In Docker:
the image builds, starts, signs in, clones a public repository and sandboxes a measure command.

Workflows are tested with the scripted agent: a failing check fixed by the agent, approval and merge,
a hillclimb keeping two rounds and undoing a third, a round turned down inside a loop, parallel
branches into an artifact, a branch picked by measure and by a person, branches starting from the
change so far, an approval inside a loop answered after a restart, an agent cut off by a restart carrying on, a step's own fallback chain,
event and webhook triggers, a web call, values picked out of its JSON, an If both ways and a command
reading them, a Slack action, and an agent drafting a workflow that is checked and never saved by it.
A decide step is tested with the scripted agent answering, including a first answer that does not fit,
and a branch acting on it. Not yet tried: describing a workflow to a real model, or a decide step
answered by a real model.

Gates are tested with the scripted agent: a failing change sent back with the output and fixed, one
held back after two tries, gates found in package.json and go.mod, and guardrails learned from
session steps (checks agents ran themselves, rule files they changed). Alerts waking a Bot, folding
while it works, and handing a session's plan to a Bot are tested the same way, as are gates on a
hand-started session's review card and Merge, and on a workflow approval that merges. A flaky gate
(fails, then passes on the same code) is tested to let the change through without sending it back,
to show on Overview's gate health, and to ask in Needs you once, starting a fix session on an answer. Not yet tried: a real model
fixing a real lint failure. Evals are tested with a scripted
agent that follows a rule only when told it, including a rule that is already a principle being
taken out of the "without" runs. Not yet tried: an eval with a real model. Replays are tested the
same way: past work run again from its own commit after main moved on, scored by a check, one
rollout card, and approving it adds the principle and the Writing code pick. Not yet tried: a replay
with a real model or harness.
What helped is tested on recorded collections (sessions, gate runs, checks, Needs you, forks,
rules): its counts per principle, project goal, taste line and Bot brief, a hidden eval session left
out, and nothing named with too few changes. Not yet tried: whether people act on it.

The AG-UI endpoint is tested with AG-UI's own client (`HttpAgent`) against the scripted agent: a chat over
several runs, an approval with an edited command, the app's own tools, shared state both ways, a failure,
a stop, coming back partway through, and what a wrong key or answer gets. Not yet tried: a real CopilotKit
app in front of it, or a real model behind it. The live chat, questions and the shared draft are tested and
were driven with the scripted agent; a real model's stream has not been.
An app that asks again, changes an earlier message or runs on from an earlier run gets a branch: a new session,
with the one it left still here. AG-UI's draft meta events (a thumbs up on a message) are not in its released
protocol, so they are not here either. Agents that speak only A2A need an AG-UI adapter in front.

Sessions on AG-UI agents are tested against a stand-in server that speaks the protocol: streamed and chunked
words, reasoning, helpers, a plan, file and command tools run here, interrupts old and new, state, A2UI
surfaces, an error and a stop, work left running, what an agent remembers, a helper that waits for an answer. A2UI is tested for both versions' bindings, functions and checks, for refusing
what it does not know, and in the browser. Not yet tried: an agent from a real framework, or a real model
writing A2UI.

Pages of MCP tools are tested with a stand-in server: the page sealed from the app, calls to its own server, rules
holding for it, an AG-UI app and an AG-UI agent on either side. Not yet tried: a published MCP App. A page's
server is started again only by the agent's next turn, and full screen is not offered.

Files on a message, pictures from a step, sources and branching are tested with the scripted agent and the
AG-UI stand-in: kept out of the commit, never read or written through a link, sent to the agent as parts.
Claude Code opens them by path; Mastra, ACP and AG-UI agents are handed pictures. Not yet tried with a real
model looking at one.

Forks are tested with the scripted agent asking, a person answering with another option, and the
answer arriving as the next message. Not yet tried: whether a real model asks at the right moments,
and how often, at each of the three settings.

Role presets and Needs you rules are tested with the scripted agent: applying, switching, keeping and removing a preset, and a rule filing away a report but never an approval. Not yet tried: a preset's Bots and workflows with a real model, a workflow with a real model or on a real schedule, any agent working inside the container, a fallback set off by a real provider's rate limit or outage (tested with a scripted agent), a real ntfy server, Web Push delivered by a real browser's push service, a real custom provider, opening a pull
request or merge request against real GitHub or GitLab (tested with stand-ins for gh and glab), a real glab sign-in, pushing an approved branch to a real remote, real Slack, Linear or Jira, a real telemetry
collector, MCP tools listed for a real agent, `knowledge_search` chosen by a real agent, search by meaning against a real embedding model (tested with a stand-in endpoint), command hooks with a real agent, a timed wake, signing in to a real Claude Code or Codex from Your agents (tested with a stand-in CLI that prints a link and asks for a code; the real `claude auth login` was started and its link and code prompt read, but not finished), the public share page served from real GitHub Pages (tested in Chromium from a local static server), a real Standard Agents runtime (tested with a stand-in for its thread API; the WebSocket stream itself is not exercised).

Licensed Apache-2.0. See [NOTICE](NOTICE).
