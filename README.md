# goalkeeper

A self-hosted software agent workspace in the shape of Devin, where **everything is a plugin**.
You give a Bot a goal, not a backlog. It inspects the code, finds the biggest gap, delegates it to
other agents, and brings you only the decisions that are yours.

"goalkeeper" is a working name.

![A Bot, its chat and what it needs from you](docs/bot.png)

## Run it

Needs Node 22.19+, pnpm, git, and either the `claude` CLI (signed in) or a model key for the Mastra
runner. Tried on macOS only.

```sh
pnpm install
pnpm build && pnpm start     # prints a link with a one-time token: open that link
pnpm dev                     # the same, with live reload
```

Then add a local repository under Settings → Repositories, and either ask for something on the home
page or create a Bot.

| Variable | Meaning |
|---|---|
| `GOALKEEPER_PORT` | Port, default 4300 (loopback only) |
| `GOALKEEPER_DATA` | Data folder, default `~/.goalkeeper` |
| `GOALKEEPER_CLAUDE_MODEL` | Model for the Claude Code runner |
| `GOALKEEPER_MASTRA_MODEL` | `provider/model` for the Mastra runner, with that provider's API key |

## How a Bot works

1. You write its **goal**, **how you know**, what it may do and what it must **ask first**.
   Optionally a **measure**: a command of yours that prints a number.
2. On each wake (by hand or on an interval) a read-only lead session inspects the code and plans.
3. It delegates at most three tasks, each to its own session, stating what each should improve.
4. goalkeeper runs your measure three times before and after. It is "held" only if every run after
   beats every run before. The agent that built the change has no say in this.
5. **Needs you** gets one card per change (approve and merge), per choice, and a report.
6. It remembers what was approved, turned down, answered, or failed to help.

## What keeps agents in bounds

- Each session works in **its own clone**. Your repository changes only when you approve or press
  Merge, and merging is refused if you have uncommitted changes.
- The Claude Code runner uses Claude Code's OS sandbox: no network, no writes outside the clone.
  No settings or hooks are loaded from the repository.
- Git hooks are off and each clone's git config is restored before the server runs git in it.
- The API listens on loopback and needs the token from the printed link, so an agent cannot approve
  its own work.

**What it does not protect against:** sandboxed agents can still *read* files your user can read,
including `~/.goalkeeper`. Secrets are stored unencrypted and handed to agents. The setup command,
the Shell tab's prompt, and anything you merge run unsandboxed as you. Do not expose the port.

## Plugins

Each folder in `plugins/` is one plugin. The kernel (`packages/server/src/kernel.ts`) and the shell
(`packages/web/src/Shell.tsx`) have no product features. Turn plugins on and off under
Settings → Plugins; it applies at once and is refused while a session is working.

| Plugin | Adds |
|---|---|
| `store`, `repos` | Records on disk; repositories and session clones |
| `sessions` | Home composer, session list, chat |
| `session-progress`, `-shell`, `-code`, `-browser` | The tool tabs |
| `runner-claude-code`, `runner-mastra` | What does the work |
| `ask` | A read-only composer mode |
| `bots`, `needs-you`, `checks` | Goals, the decision inbox, before/after measurement |
| `review`, `github` | Agent review of a diff; open a pull request |
| `wiki`, `knowledge`, `automations`, `secrets`, `search` | As named |
| `plugins-manager` | Settings and this list |

Writing one: [docs/plugins.md](docs/plugins.md).

## Compared with Devin: what is missing

The layout was matched from Cognition's public pages and docs, not from a logged-in account, so
expect differences in detail. Not built:

- Cloud machines. A session is a clone on your computer, not a separate VM.
- Computer use: an agent driving a browser or desktop, screen recordings. The Browser tab is a
  preview you look at.
- Slack, Teams, mobile, voice, iMessage.
- Integrations such as Linear, Jira, and GitHub triggers or review comments.
- A built-in editor (the Code tab is read-only), session sharing, teams, accounts, billing.
- Agent network access: use a repository's setup command to install dependencies.
- Replies stream a block at a time, not word by word, and the UI polls every second or two.

## Tested, and not

`pnpm test` and `pnpm typecheck`. The tests drive the real plugins with a scripted agent, and run the
Mastra runner against Mastra's test model. Run by hand with a real Claude Code agent: a session, a
Bot from goal to merge, wiki generation, a review, and an automation (run on demand).

Not yet tried: the Mastra runner with a real model, opening a pull request, a timed wake or automation
firing on its own, Linux.

Licensed Apache-2.0. See [NOTICE](NOTICE).
