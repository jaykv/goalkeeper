# Commands decide what they can

2026-12-08 · Jay. The short version is belief 9 in [SOUL.md](SOUL.md).

> **If a command can decide it, a command decides it. Agents judge only what is left, and that
> judgment is measured too.**

## Why

"Software factory" has stopped meaning anything. What actually improves outcomes with agents is a
list of concrete techniques, most of which push agent judgment into determinism: a type, a lint
rule, a test, a gate. Those are more predictable than a prompt, cost far fewer tokens, are code you
own, and lock you into no vendor. A tiny sliver needs agent judgment (rules, skills, prompts,
review), and that sliver should be evaluated so you know it helps rather than hoping it does. The
best "factory" is the one you build yourself out of your own checks. (Paraphrased from a talk and
post on the subject; the layer list below is theirs.)

This fits the workshop. The codebase governs itself through verification, so people spend their
judgment only at the forks where it changes the result. See [Workshop, not factory](workshop-not-factory.md).

It applies twice: to goalkeeper's own code, and to every codebase goalkeeper's agents work on.

## The layers

Cheapest and surest first. Reach for a lower number before a higher one.

| #   | Layer           | What it is                                                                                         |
| --- | --------------- | -------------------------------------------------------------------------------------------------- |
| 1   | Codebase shape  | Types that make illegal states unrepresentable, deep modules, clear boundaries, codemods, deleting dead code so agents cannot copy the wrong pattern |
| 2   | Static analysis | Type checking, custom lint rules, formatters, import-boundary checks, dead-code detection          |
| 3   | Tests           | Integration and end to end over unit, snapshot and golden, property-based, model-based, differential, contract, mutation |
| 4   | Formal methods  | Model checking (TLA+), proof assistants, SMT solvers, design by contract                           |
| 5   | Runtime         | Assertions and invariants, deterministic simulation, record and replay, tracing, flags, canaries   |
| 6   | Feedback loop   | CI gates, hermetic builds, sandboxes, fast test loops, evals: what makes 1 to 5 usable by agents   |
| 7   | Agent judgment  | Rules, skills, prompts, review: only what no layer above can decide, and evaluated                 |

## The same idea, said as five layers

Another way to say it, from a second post on the same theme: a "factory" is really an agent-native
codebase, and the codebase your agents work in is the thing you are building. Agent slop piles up
when there are not enough guardrails, so invest in strictly enforced checks first and use prose last:

1. **Codebase conventions**: good API design and architecture; your code is the documentation agents read.
2. **Static analysis**: lint, types, tests, CI.
3. **Runtime verification**: smoke tests, Playwright, fuzzing.
4. **Prose**: skills, AGENTS.md. The last resort, not the first.
5. **Human review**.

Then work alongside your agents for a few days, read what they did, and add a guardrail wherever
they went wrong. And keep two lanes: well-defined work (bugs, errors, slow queries, slow tests) goes
straight to agents that run on their own, while open-ended work (goals, ideas, prototypes,
trade-offs) happens in a session with a person until the plan is clear, and is then handed off.
Alerts and bug reports should wake an agent without anyone passing them on.

How goalkeeper does each of these:

| Idea                                   | In goalkeeper                                                                                                 |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Checks first, prose last               | Gates on every Bot change; Principles page asks whether a check could hold a rule before you write it         |
| Runtime verification                   | Gates of the runtime kind: smoke and end-to-end scripts, `playwright.config`, fuzz scripts are suggested      |
| Read the traces, add guardrails        | Gates › Seen in agents' work: checks agents kept running themselves (gate on it), and lint, type, test or CI config they kept changing (protect it). Read from session steps, no model |
| Human review last                      | Needs you, after gates pass; a held-back change has nothing to approve                                       |
| Lane 1: well-defined work runs alone   | Bots on a goal and schedule, workflows on triggers, hillclimb                                                 |
| Lane 2: think it through with a person | Sessions, Plan first, forks; **Hand to a Bot** in a session's header sends the plan you reached to a Bot      |
| Alerts prompt an agent                 | **Alerts** (Settings › Alerts): each Bot can have its own address; an alert wakes it, given as data; alerts during a run fold into one. Workflows have webhook triggers too |
| One coordinator, a fleet of agents     | A Bot's lead session plans and delegates up to three sessions; Keeper drives the interface                    |

## Rules we hold ourselves to

1. **Before writing a rule for agents, ask whether a check could hold it instead.** A line in
   AGENTS.md that a test could enforce becomes the test.
2. **Guardrails come from evidence.** Read what agents actually did, and add a check where they went
   wrong, rather than guessing up front.
3. **A failing check goes back to the agent with its output, not to a person.** A person sees a change
   only after the codebase's own gates pass, or is told plainly that it did not.
4. **The agent that made a change does not get to say whether it worked.** Measures, gates and
   verdicts are run by goalkeeper, in a sandbox, on the agent's copy.
5. **Label judgment where it appears.** Deterministic steps say "no model"; a model's answer says
   "judged". People should always know which kind of yes they are looking at.
6. **Judgment is measured.** A rule, skill, prompt or reviewer earns its place by changing outcomes
   that a command can count (gates passed, measures held, changes approved), not by sounding right.
7. **People pick the checks.** goalkeeper finds the makings of gates in a repository, and a person
   decides which ones they trust and are fast enough. No model decides what counts as passing.

## Where goalkeeper stands

### In the codebases it works on

| Layer             | What exists                                                                                                                       | Gap                                                                                       |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 1 Codebase shape  | Nothing of its own: it is the repository's job                                                                                    | A Bot or workflow template for codemods and dead-code removal                             |
| 2 Static analysis | **Gates** (Settings › Gates): types, lint, import rules run on every Bot change, found in package.json, Cargo.toml, go.mod, pyproject, Makefile | Gates on hand-started sessions and workflow changes, not only Bots                        |
| 3 Tests           | Gates run test commands; workflow `check` steps; templates guess the test command                                                 | Shipped: scheduled mutation gates (Stryker, mutmut, cargo-mutants, go-mutesting)            |
| 4 Formal methods  | A gate can run any checker (TLC, Lean, Z3) as a command                                                                           | No templates or hints yet                                                                 |
| 5 Runtime         | Measures sampled three times before and after ("held" only if every run beats every run); Protect and Forbid rules enforced at merge and tool call; watchdog; provenance; OpenTelemetry traces | Shipped: **Replays** run finished sessions again from their starting commit (below); no canary step                                         |
| 6 Feedback loop   | Each session in its own clone, sandboxed; failures sent back with output (gates, workflow checks); hillclimb keeps only measured gains; deterministic workflow steps marked "no model" | Gate results over time per repository on Overview                                         |
| 7 Agent judgment  | Principles, taste, Bot briefs, Second opinion, `decide` steps (marked "judged"); trust earned through supervised runs. **Evals** (Settings › Evals, or "Does it help?" on a principle): real tasks run with and without a rule, scored by a command | Evals for taste lines, Bot briefs and the reviewer; reading outcomes already recorded without new runs |

### In goalkeeper's own repository

| Layer             | What exists                                                                       | Gap                                                                        |
| ----------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 1 Codebase shape  | Strict TypeScript; every feature an integration; one reaches another only through its `api.ts` (types, hooks, services, server helpers) or, from a page, its `ui.tsx` | None known                                                                  |
| 2 Static analysis | `tsc --noEmit`; `test/boundaries.test.ts`: kernel and shell import no integration, and no reach past an `api.ts` or `ui.tsx`, and no page in an `api.ts`; `test/kernel-surface.test.ts`: the kernel's exports are recorded; `test/unused-exports.test.ts`: every export is imported | No linter or formatter                                                       |
| 3 Tests           | Integration tests through the real kernel with a scripted agent; vet screens and flows against the real server | No property-based or mutation tests                                         |
| 6 Feedback loop   | `pnpm vet gate`; tests never start a real model                                    | vet is not available in the cloud container; the harness is run by hand    |
| 7 Agent judgment  | AGENTS.md, SOUL.md, these docs. Each AGENTS.md rule names its test (`person-only`, `no-model`, `one-process`, `kernel-surface`, `boundaries`, `unused-exports`) or says why none can | Hooks over callbacks, files for state, and the README staying true are still prose |

## Replays: try a setup on work already done

Shipped 2026-12-11. Before switching agent or model, or changing a Bot's brief or your standards,
Settings › Replays runs it on finished work first. Pick up to ten finished sessions; each is pinned
to the commit its copy started from (`at` on a new session), so every setup meets the same code
whatever main looks like now. Describe two to four setups: the first is what you use now, the others
change the agent, the model, add lines agents are told (a brief, a standard), or take out lines
carrying given words. Each task runs once per setup (up to three times each), in its own hidden,
sandboxed copy, and a command scores each result: a check you write, or the repository's gates. No
model grades another.

The page shows the results side by side: tasks down, setups across, a mark per run linking to its
session, and passed, tokens, cost and minutes per setup. A setup is named best only when it passed
more than every other; a tie names nobody. When a setup other than today's wins, Needs you gets one
approve card that says exactly what approving changes: the Bot's agent and model (replaying a Bot's
work) or Writing code in Who does what, a new principle for added lines, and principles removed for
taken-out lines. Nothing changes until a person approves; dismissing keeps what you have. A new run
replaces an unanswered card rather than adding a second.

`test/replay.test.ts` holds it with a stand-in agent that follows a rule only when told it: replays
start from the old commit after main moved on, the rule's setup wins two to zero, one card is
raised, and approving it adds the principle and the Writing code pick.

Built ahead of exporting a factory description file (in the spirit of Warp's Open Factory Spec):
measuring a change on real past work fits "commands decide" better than describing a setup.

## Next, in order

1. **More evals for judgment.** Evals exist for any rule, skill or prompt (with and without, scored
   by a command). Reading what is already recorded shipped first (integration `outcomes`, "What
   helped"): for each principle, goal, taste line and Bot brief, the changes started since it was
   written against those before, on four counts: passed gates the first time, approved by you,
   measure held, and the agent's own lean matching your pick at a fork. Plain k of n on each side;
   a difference is named only with 5 changes on each side and a gap of 20 points, otherwise it says
   too few to tell. It shows under each rule where it is edited (Principles, Your taste, a Bot's
   brief) and as an Overview card, and says before and after is not a fair test. Next: evals for
   taste lines, Bot briefs and the Second opinion reviewer, started from a rule that shows a
   difference here.
2. **Gates everywhere.** Hand-started sessions and workflow changes run the same gates before Merge
   is offered.
3. **Gate health on Overview.** Shipped: per gate, a column per day for two weeks, pass rate,
   median time, "slower" when this week takes half again as long as last, and "flaky" when a gate
   failed and then passed on the same code (every failure is tried once more). Flaky or slowing
   lifts the Gates section above the fold. Needs you asks once per flaky gate: fix the gate, fix
   the code it checks, leave it for a week, or say what to do; an answer starts a session. Skipping
   or quarantining a gate is not offered.
4. **Mutation testing gate.** Shipped: Settings > Gates reads the repository and offers the tool for
   each stack it has (Stryker for JavaScript and TypeScript, mutmut for Python, cargo-mutants for
   Rust, go-mutesting for Go), saying what to install when it is not there yet. It is opt-in and
   runs on a schedule (daily, weekly, every two weeks) in its own copy, never on a change, and never
   holds one back. Overview shows the share of planted bugs caught, run by run, next to gate health,
   and lifts the Gates section when it drops 5 points or a run did not finish. Bugs the tests missed
   go to Needs you as one card, a row per file and line; "Write a test for each" (or your own words)
   starts a session that writes tests without touching the code. Asked again only for new survivors,
   or a week after tests were asked for. Not yet: running only on files changed since the last run.
