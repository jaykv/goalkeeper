import {
  HttpError,
  requireString,
  type ServerSetup,
} from "@goalkeeper/sdk/server";
import { BotsService } from "../bots/api.ts";
import { RulesService } from "../needs-you-rules/api.ts";
import { ReposService } from "../repos/api.ts";
import { SessionsService } from "../sessions/api.ts";
import { StoreService } from "../store/api.ts";
import { ThemesService } from "../themes/api.ts";
import { WorkflowsService } from "../workflows/api.ts";
import { checkWorkflow } from "../workflows/define.ts";
import { randomUUID } from "node:crypto";
import type { Applied } from "./api.ts";
import { guessTestCommand } from "./test-command.ts";
import { fill, OVERVIEW_AREA, overviewLayout, PRESETS } from "./presets.ts";

const setup: ServerSetup = (ctx) => {
  const applied = ctx.use(StoreService).collection<Applied>("presets-applied");
  const repos = ctx.use(ReposService);
  const sessions = ctx.use(SessionsService);

  const get = (id: string) => {
    const preset = PRESETS.find((p) => p.id === id);
    if (!preset) throw new HttpError(404, "No such preset");
    return preset;
  };

  /** Takes away what a preset made that is still there; what you made yourself is never touched. */
  const undo = (was: Applied) => {
    const bots = ctx.optional(BotsService);
    const workflows = ctx.optional(WorkflowsService);
    const rules = ctx.optional(RulesService);
    const live = (ids: string[], list: { id: string }[] = []) =>
      ids.filter((id) => list.some((x) => x.id === id));
    for (const id of live(was.bots, bots?.list())) bots!.remove(id);
    for (const id of live(was.workflows, workflows?.list()))
      workflows!.remove(id);
    for (const id of live(was.rules, rules?.list())) rules!.remove(id);
    applied.delete("current");
  };

  ctx.route("GET", "/presets", () => ({
    presets: PRESETS.map((p) => ({ ...p, overview: overviewLayout(p) })),
    applied: applied.get("current") ?? null,
  }));

  // What to fill the test command with: read from the repository, so the guess fits its language.
  ctx.route("GET", "/presets/test-command", ({ query }) => ({
    guess: guessTestCommand(repos.get(String(query.repoId ?? "")).path) ?? null,
  }));

  ctx.route("POST", "/presets/:id/apply", ({ params, body }) => {
    const preset = get(params.id!);
    const repoId = repos.get(requireString(body, "repoId")).id;
    const test =
      String(body.test ?? "").trim() ||
      guessTestCommand(repos.get(repoId).path)?.command ||
      "npm test";
    if (test.length > 300)
      throw new HttpError(400, "The test command is too long");
    const ready = sessions.runners().filter((r) => !r.unavailable());
    const runner = body.runner
      ? ready.find((r) => r.id === body.runner)?.id
      : ready[0]?.id;
    if (!runner)
      throw new HttpError(
        409,
        body.runner
          ? `No agent "${body.runner}" is ready`
          : "No agent is ready: add a model first",
      );

    const bots = ctx.optional(BotsService);
    const workflows = ctx.optional(WorkflowsService);
    const rules = ctx.optional(RulesService);
    const themes = ctx.optional(ThemesService);
    const was = applied.get("current");
    if (was && body.replace !== false) undo(was);

    const skipped: string[] = [];
    if (preset.bots.length && !bots) skipped.push("Bots");
    if (preset.workflows.length && !workflows) skipped.push("Workflows");
    if (preset.rules.length && !rules) skipped.push("Needs you rules");
    if (!themes) skipped.push("Overview layout");

    // Checked like any workflow before anything is made, so a bad one leaves nothing half done.
    const drafts = workflows
      ? preset.workflows.map((w) =>
          checkWorkflow({ ...fill(w, test), repoId, runner, enabled: true }),
        )
      : [];
    const made: Applied = {
      id: "current",
      presetId: preset.id,
      name: preset.name,
      at: Date.now(),
      repoId,
      bots: (bots ? preset.bots : []).map(
        (b) => bots!.create({ ...fill(b, test), repoId, runner }).id,
      ),
      workflows: drafts.map(
        (d) =>
          workflows!.save({
            ...d,
            id: randomUUID().slice(0, 8),
            createdAt: Date.now(),
          }).id,
      ),
      rules: (rules ? preset.rules : []).map(
        (r) => rules!.add({ ...r, by: preset.name }).id,
      ),
      skipped,
    };

    if (themes && body.layout !== false) {
      const theme = themes.active();
      const { order, hidden } = overviewLayout(preset);
      const layout = {
        ...theme.layout,
        start: preset.layout.start,
        order: { ...theme.layout.order, [OVERVIEW_AREA]: order },
        hidden: { ...theme.layout.hidden, [OVERVIEW_AREA]: hidden },
      };
      // Your own theme is changed in place, as arranging the page would; a built-in one is copied.
      const name = theme.builtin
        ? `${theme.name}, ${preset.name.toLowerCase()}`
        : theme.name;
      made.themeId = themes.save(
        { ...theme, name: name.slice(0, 60), layout },
        theme.builtin ? undefined : theme.id,
      ).id;
    }
    return applied.put(made);
  });

  ctx.route("DELETE", "/presets/applied", ({ query }) => {
    const was = applied.get("current");
    if (!was) return;
    // `keep=1` forgets which preset it was, and keeps everything it made as your own.
    if (query.keep === "1") applied.delete("current");
    else undo(was);
  });
};
export default setup;
