# Working on goalkeeper

Read `README.md` and `docs/integrations.md`.

- A feature is an integration. Do not add product features to the kernel or the shell.
- React to or change another integration through a hook, declared in its `api.ts`, not a callback.
- Import another integration only through its `api.ts`, or from a page its `ui.tsx`. Need more? Add
  it there.
- One process, files for state. Do not add a service to deploy; make it an integration that stays
  off without its environment.
- After each edit: `pnpm vet affected`. Before saying a change works: `pnpm vet gate`, then look at
  the shots in `.vet/shots/`. Add a screen (`vet.config.ts`) or flow (`flows/`) for new behaviour.
  Never skip or `allow` a check to get green. `pnpm vet note "<what>"` when vet gets in the way.
- Tests and the vet harness must never start a real model: `test/helpers.ts` leaves the runners out.
- To explore the running app by hand, `pnpm exec agent-browser` (`agent-browser skills get core`).
- Commands decide what they can (`docs/commands-decide.md`): before adding a rule here, ask whether a
  test could hold it, and write the test. `test/boundaries.test.ts` holds the import rule above.
- Nothing may let an agent merge, push or answer a decision without a person.
- Keep "What is missing" and "Tested, and not" in the README true.
