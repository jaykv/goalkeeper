# SOUL

What goalkeeper is for, and what it will not become. Read this before deciding what to build next.

## What it is for

goalkeeper is a workshop where people and agents build software together. You give a Bot a goal,
not a backlog. Agents do the work, check it against the codebase's own gates, and bring you only the
decisions that are yours. Its motto: **if a command can decide it, a command decides it.**

## What we believe

1. **The best version is the best experience.** A feature is done when using it feels right, not
   when it exists. Polish is the work, not the afterthought, and it never stops: every round of the
   improvement loop asks what would make the next person's minute better.

2. **A workshop, not a factory.** A factory runs one process someone else defined and leaves people
   a final go/no-go. A workshop lets the codebase govern itself through verification, sets a floor
   the whole organization shares, and leaves each person free to steer where taste matters. See
   [Workshop, not factory](workshop-not-factory.md).

3. **People make the specific decisions.** Tools here should raise human creativity and precision
   in saying exactly what you want. Prefer a feature that lets someone make a specific, defined
   choice over one that hands the choice to the model: yielded decisions make average products.
   Agents stop and ask at real forks, with options, trade-offs and a lean, and keep working on the
   rest while they wait.

4. **Needs you is the one place to check.** Everything else runs itself: Bots on their goals,
   workflows on their triggers, the improvement loop on the product. If something needs a person, it
   lands in Needs you, answerable in a keystroke. If you have to go looking for it, that is a bug.

5. **Understand everything at a glance.** Overviews, stats and run graphs exist so a person can see
   what agents did and why without reading transcripts.

6. **Sharing is built in.** A Bot or workflow travels as a share code or link that carries the whole
   thing as plain data: no package to publish, no server, nothing to execute. Before anything shared
   is added, it says what it will do.

7. **Everything is an integration.** Every feature is a folder under `integrations/` that can be
   turned off, replaced or written by someone else. Code hosts, runners and models are peers you plug
   in, and a new setup starts minimal.

8. **Trust is earned, then given.** A new Bot says its job back before it starts, runs supervised for
   its first rounds, and only then runs on its own. The floor (forbidden actions, protected paths)
   holds no matter whose taste says otherwise.

9. **Commands decide what they can.** If a type, a lint rule, a test or a gate can decide something,
   it decides it, not an agent's judgment and not a person's review. Every change runs through its
   codebase's own gates before anyone sees it; failures go back to the agent with the output. Agent
   judgment (rules, prompts, review) is kept for what no check can decide, labelled where it
   appears, and measured. See [Commands decide what they can](commands-decide.md).

## What it will not become

- A software factory, a word that now means nothing; we name the techniques instead.
- A place where a prompt does a job a check could do.
- A process that turns people into reviewers of output they did not shape.
- A place where the AI quietly makes the calls that were yours to make.
- A platform where sharing an agent means writing, publishing and installing a package.
- Another issue tracker with agents attached.
