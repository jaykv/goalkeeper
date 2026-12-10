# Workshop, not factory: org standards plus personal taste

2026-12-06 · Jay. The short version of these beliefs is in [SOUL.md](SOUL.md).

## Factory vs workshop

A factory is a process someone else defined, run the same way for everyone, with people reduced to a
final go/no-go. goalkeeper should be a workshop: the codebase governs itself through verification,
the org sets a floor, and each person steers the choices where taste matters.

|                               | Factory                                 | Workshop (goalkeeper)                                                              |
| ----------------------------- | --------------------------------------- | ---------------------------------------------------------------------------------- |
| Who defines the process       | Management, once, centrally             | The codebase's own gates, plus each person's workflows                             |
| What makes output trustworthy | Review by the same agents that wrote it | Verification in the repo: tests, static analysis, protected paths, measured checks |
| Where people sit              | Final go/no-go                          | At the forks: choices with real trade-offs, asked while the work is underway       |
| What varies per person        | Nothing, by design                      | Style, trade-off leanings, how much the agent asks                                 |
| What "done" means             | It works                                | It works, then keep iterating toward what you actually want                        |
| Who wants it                  | CTOs                                    | Engineers (poteto's point)                                                         |

What both sides want is the same list: idea to working software fast, confidence it does what was
meant, security, and code that stays adaptable. A factory buys consistency by removing judgment. The
workshop buys it by putting the shared parts into the codebase and the floor, which frees people to
spend their judgment only where it changes the result.

The junior-engineer worry is answered by the floor, not by a centralized workflow: forbidden actions,
protected files and required checks hold for everyone, whatever their personal taste says.

The two are not mutually exclusive. The same codebase, floor and standards can run a fully automated
lane where agents churn on their own, and a steered lane where a few people take the forks and try
different things. In goalkeeper the lane is a per-person setting (how often agents stop to ask), not
a separate system: "rarely" is close to a factory, "often" is a workshop, and both read the same
layers.

## Layers: org floor, codebase defaults, personal taste

Every agent reads four layers, and the order of precedence is fixed so nobody has to argue about it.

1. **Floor (organization, locked).** Enforced, not asked: forbidden tool calls, protected paths,
   required checks. Already exists as Principles forbid/protect. Personal taste never overrides it.
2. **Org standards (organization, default).** How we like things done. A person may lean another
   way, and the agent is told whose word it is.
3. **Codebase standards (project).** Conventions for this repository, written once by a guided
   setup, kept in the repo so the code carries its own rules.
4. **Your taste (person).** Your own leanings: style, trade-offs, how often to stop and ask. Told
   only to agents working for you. Beats layers 2 and 3, never layer 1.

The goldilocks rule: an org marks each standard as **locked** or **default**. Locked is the floor.
Default is a starting point that each person can override, and every override is visible, so the org
learns which standards people keep overriding and why.

Taste grows from decisions, not from a questionnaire. Each time you answer a fork, you can keep the
answer as taste in one tap, so the agent stops asking that kind of question.

## Features, ranked

The top seven are shipped on main (`integrations/taste`, locked principles, `integrations/standards`, Gates,
`integrations/watch-tests`); the rest come later, in this order.

| Rank | Feature                       | What it gives                                                                                                                                       | Status                                         |
| ---- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| 1    | Forks                         | Agents stop at a real implementation choice and ask with options, trade-offs and a lean; the agent keeps working on everything else; you answer in Needs you in one key | Shipped                                        |
| 2    | Your taste                    | A personal layer told only to your agents; a fork answer can become taste in one tap                                                                | Shipped                                        |
| 3    | Locked vs default standards   | Org marks each principle locked or default; your taste can lean away from a default, never a locked one; overrides are counted                      | Shipped                                        |
| 4    | Where you changed the outcome | Per fork: did you pick the agent's lean or not; a running share shows where your judgment differs                                                   | Shipped (on the Taste page)                    |
| 5    | Guided standards setup        | An interview that writes org and codebase standards into shared markdown in the repo                                                                | Shipped (`/standards`; section in AGENTS.md)    |
| 6    | Required checks per codebase  | Tests, lint, static analysis and security scans every change must pass before it reaches Needs you                                                  | Shipped as Gates; see [Commands decide](commands-decide.md) |
| 7    | Watch it being tested         | Per agent: live test output, or screenshots of a UI change, with feedback sent straight back                                                        | Shipped (`watch-tests`: Tests tab, line on Runs) |
| 8    | Try it yourself               | One click to run the session's branch locally for manual testing                                                                                    | Later                                          |
| 9    | Agent pool by intent          | Configured agents by job and model sharing the same layers                                                                                          | Later (Bots and runners cover part)            |

## Proving the human adds value

The burden of proof is real, so the tool should measure it instead of assuming it. Each fork records
the agent's lean and what the person picked. Picks that differ are the person's fingerprint on the
work; if a person always agrees, their forks should become taste and stop being asked.

Two numbers follow from that and appear on the Taste page now: how often you differ from the agent's
lean, and how many questions your taste has already answered for you. Later, tie each differing pick
to what happened after (Checks verdicts, reverts) to show whether the human pick was better.

Open questions:

- Should a fork block the agent at that point, or let it proceed on its lean after a timeout? Built
  as: it keeps working on everything else and waits on that one choice.
- Where do codebase standards live: in goalkeeper, or written into the repo (AGENTS.md) so other
  tools read them too? Built as both: they are principles (so taste respects the lock) and one marked
  section of each repository's AGENTS.md (`**Locked:**` or `**Default:**` per line), read back in
  when the interview runs again, so a hand edit there is kept. Org standards are written into each
  project's repositories when that project's interview runs; another project's copy updates on its
  next run.
- Team view: aggregate overrides per standard so an org sees which defaults people keep leaning away
  from.

Sources: [Software Factories, Light and Dark](https://addyosmani.com/blog/software-factories/) (Addy
Osmani); poteto's X thread, as quoted by Jay (x.com blocks fetching).
