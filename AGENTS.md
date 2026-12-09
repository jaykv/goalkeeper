# Working on goalkeeper

Read `README.md` and `docs/integrations.md`.

- A feature is an integration. Do not add product features to the kernel or the shell.
  `test/kernel-surface.test.ts` holds what `packages/` offers to `test/fixtures/kernel-surface.json`;
  growing it is a deliberate change (`pnpm tsx test/surface.ts --write`, and say why).
- React to or change another integration through a hook, declared in its `api.ts`, not a callback.
  No check: whether a function passed across is a callback or a hook's handler is a judgment.
- Import another integration only through its `api.ts`, or from a page its `ui.tsx`. Need more? Add
  it there. `test/boundaries.test.ts` holds this.
- One process, files for state. Do not add a service to deploy; make it an integration that stays
  off without its environment. `test/one-process.test.ts` holds this: one compose service, and no
  integration runs while a setting it needs is missing. Files for state has no check yet.
- After each edit: `pnpm vet affected`. Before saying a change works: `pnpm vet gate`, then look at
  the shots in `.vet/shots/`. Add a screen (`vet.config.ts`) or flow (`flows/`) for new behaviour.
  Never skip or `allow` a check to get green (`test/one-process.test.ts` finds an `allow`; a skip
  only a reviewer can see). `pnpm vet note "<what>"` when vet gets in the way. Running vet and
  looking at the shots is yours to do: no command can say you looked.
- Tests and the vet harness must never start a real model: `test/helpers.ts` leaves the runners out.
  `test/no-model.test.ts` holds this.
- To explore the running app by hand, `pnpm exec agent-browser` (`agent-browser skills get core`).
- Commands decide what they can (`docs/commands-decide.md`): before adding a rule here, ask whether a
  test could hold it, and write the test. Each line here names its test, or says why none can.
- Export only what something imports: `test/unused-exports.test.ts` holds this (the SDK excepted).
- Nothing may let an agent merge, push or answer a decision without a person.
  `test/person-only.test.ts` holds this: every merge and push sits in a route a person calls or a
  card's approved action, and code closes a card only with `ack` or `dismiss`.
- Keep "What is missing" and "Tested, and not" in the README true. No check: whether prose is true
  needs reading.
