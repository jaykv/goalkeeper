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

## Rules we hold ourselves to

1. **Before writing a rule for agents, ask whether a check could hold it instead.** A line in
   AGENTS.md that a test could enforce becomes the test.
2. **A failing check goes back to the agent with its output, not to a person.** A person sees a change
   only after the codebase's own gates pass, or is told plainly that it did not.
3. **The agent that made a change does not get to say whether it worked.** Measures, gates and
   verdicts are run by goalkeeper, in a sandbox, on the agent's copy.
4. **Label judgment where it appears.** Deterministic steps say "no model"; a model's answer says
   "judged". People should always know which kind of yes they are looking at.
5. **Judgment is measured.** A rule, skill, prompt or reviewer earns its place by changing outcomes
   that a command can count (gates passed, measures held, changes approved), not by sounding right.
6. **People pick the checks.** goalkeeper finds the makings of gates in a repository, and a person
   decides which ones they trust and are fast enough. No model decides what counts as passing.

## Where goalkeeper stands

### In the codebases it works on

| Layer             | What exists                                                                                                                       | Gap                                                                                       |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 1 Codebase shape  | Nothing of its own: it is the repository's job                                                                                    | A Bot or workflow template for codemods and dead-code removal                             |
| 2 Static analysis | **Gates** (Settings › Gates): types, lint, import rules run on every Bot change, found in package.json, Cargo.toml, go.mod, pyproject, Makefile | Gates on hand-started sessions and workflow changes, not only Bots                        |
| 3 Tests           | Gates run test commands; workflow `check` steps; templates guess the test command                                                 | Mutation testing to check the tests themselves                                            |
| 4 Formal methods  | A gate can run any checker (TLC, Lean, Z3) as a command                                                                           | No templates or hints yet                                                                 |
| 5 Runtime         | Measures sampled three times before and after ("held" only if every run beats every run); Protect and Forbid rules enforced at merge and tool call; watchdog; provenance; OpenTelemetry traces | No record and replay of a session; no canary step                                         |
| 6 Feedback loop   | Each session in its own clone, sandboxed; failures sent back with output (gates, workflow checks); hillclimb keeps only measured gains; deterministic workflow steps marked "no model" | Gate results over time per repository on Overview                                         |
| 7 Agent judgment  | Principles, taste, Bot briefs, Second opinion, `decide` steps (marked "judged"); trust earned through supervised runs. **Evals** (Settings › Evals, or "Does it help?" on a principle): real tasks run with and without a rule, scored by a command | Evals for taste lines, Bot briefs and the reviewer; reading outcomes already recorded without new runs |

### In goalkeeper's own repository

| Layer             | What exists                                                                       | Gap                                                                        |
| ----------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 1 Codebase shape  | Strict TypeScript; every feature an integration; services and hooks declared in `api.ts` | 64 older reaches into other integrations' insides                           |
| 2 Static analysis | `tsc --noEmit`; `test/boundaries.test.ts`: kernel and shell import no integration, and no new reach past an `api.ts` (the list of older ones may only shrink) | No linter or formatter; no unused-export check                              |
| 3 Tests           | Integration tests through the real kernel with a scripted agent; vet screens and flows against the real server | No property-based or mutation tests                                         |
| 6 Feedback loop   | `pnpm vet gate`; tests never start a real model                                    | vet is not available in the cloud container; the harness is run by hand    |
| 7 Agent judgment  | AGENTS.md, SOUL.md, these docs                                                     | Rules in AGENTS.md that a check could hold                                   |

## Next, in order

1. **More evals for judgment.** Evals exist for any rule, skill or prompt (with and without, scored
   by a command). Next: taste lines, Bot briefs and the Second opinion reviewer, and reading what
   is already recorded (gate runs, check verdicts, approvals) before running anything new.
2. **Gates everywhere.** Hand-started sessions and workflow changes run the same gates before Merge
   is offered.
3. **Gate health on Overview.** Pass rate and time per gate, so a slow or flaky gate is visible
   before people learn to ignore it.
4. **Ratchet the boundary list to zero** in goalkeeper itself, by moving shared helpers into `api.ts`.
5. **Mutation testing gate template**, so a repository can tell whether its tests would catch a bug.
