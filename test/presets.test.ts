import { describe, expect, it } from "vitest";
import {
  PRESETS,
  OVERVIEW_SECTIONS,
  TEST,
  fill,
} from "../integrations/presets/presets.ts";
import { symlinkSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { guessTestCommand } from "../integrations/presets/test-command.ts";
import { checkWorkflow } from "../integrations/workflows/define.ts";
import type { Inbox } from "../integrations/needs-you/api.ts";
import { gitRepo, product, until } from "./helpers.ts";

describe("role presets", () => {
  it("are each a valid set of workflows, with an Overview drawn from its real sections", () => {
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(PRESETS.length);
    for (const preset of PRESETS) {
      for (const wf of preset.workflows)
        expect(() =>
          checkWorkflow({ ...fill(wf, "pnpm test"), repoId: "r" }),
        ).not.toThrow();
      expect(JSON.stringify(fill(preset, "make check"))).not.toContain(TEST);
      for (const section of preset.layout.overview)
        expect(OVERVIEW_SECTIONS).toContain(section);
      expect(preset.layout.overview[0]).toBe("needs-you");
    }
  });

  it("sets up Bots, workflows, rules and the Overview, and switching takes the old ones away", async () => {
    const { kernel, call } = await product(() => {});
    try {
      const repo = await call("POST", "/repos", { path: gitRepo() });
      const mine = await call("POST", "/bots", {
        name: "Mine",
        repoId: repo.id,
        runner: "scripted",
        goal: "g",
        measure: "m",
      });

      const solo = await call("POST", "/presets/solo/apply", {
        repoId: repo.id,
        test: "pnpm test",
      });
      expect(solo.skipped).toEqual([]);
      const bots = await call("GET", "/bots");
      expect(bots.map((b: any) => b.name).sort()).toEqual([
        "Keep it green",
        "Mine",
      ]);
      expect(bots.find((b: any) => b.name === "Keep it green")).toMatchObject({
        runner: "scripted",
        measure: "`pnpm test` passes on the default branch.",
      });
      const flows = await call("GET", "/workflows");
      expect(flows.map((w: any) => w.name).sort()).toEqual([
        "Build, check, approve",
        "Look into failures",
      ]);
      expect(
        flows.find((w: any) => w.name === "Build, check, approve").steps[1]
          .command,
      ).toBe("pnpm test");
      expect(
        (await call("GET", "/needs-you-rules")).map((r: any) => r.by),
      ).toEqual(["Solo developer", "Solo developer"]);

      // A built-in theme is copied, laid out for the role.
      let themes = await call("GET", "/themes");
      expect(themes.active.id).toBe(solo.themeId);
      expect(themes.active.name).toBe("Standard, solo developer");
      expect(themes.active.layout.start).toBe("/needs-you");
      expect(themes.active.layout.order["page:overview"][0]).toBe("needs-you");
      expect(themes.active.layout.hidden["page:overview"]).toEqual([]);

      const data = await call("POST", "/presets/product/apply", {
        repoId: repo.id,
      });
      expect(
        (await call("GET", "/bots")).map((b: any) => b.name).sort(),
      ).toEqual(["Interface polish", "Mine"]);
      expect(
        (await call("GET", "/workflows")).map((w: any) => w.name).sort(),
      ).toEqual(["Prototype two ways", "What changed for people"]);
      expect(
        (await call("GET", "/needs-you-rules")).every(
          (r: any) => r.by === "Product and design",
        ),
      ).toBe(true);
      themes = await call("GET", "/themes");
      // The theme it made is now yours, so it is changed in place rather than copied again.
      expect(data.themeId).toBe(solo.themeId);
      expect(themes.active.layout.hidden["page:overview"]).toEqual([
        "numbers",
        "spend",
      ]);
      expect((await call("GET", "/presets")).applied.presetId).toBe("product");

      // Keeping what it made: the preset is forgotten, the Bots and workflows stay.
      await call("DELETE", "/presets/applied?keep=1");
      expect((await call("GET", "/presets")).applied).toBeNull();
      expect((await call("GET", "/bots")).length).toBe(2);
      await call("POST", "/presets/data/apply", { repoId: repo.id });
      await call("DELETE", "/presets/applied");
      expect(
        (await call("GET", "/bots")).map((b: any) => b.name).sort(),
      ).toEqual(["Interface polish", "Mine"]);
      expect(
        (await call("GET", "/bots")).some((b: any) => b.id === mine.id),
      ).toBe(true);

      await expect(
        call("POST", "/presets/nope/apply", { repoId: repo.id }),
      ).rejects.toThrow("No such preset");
      await expect(
        call("POST", "/presets/solo/apply", {
          repoId: repo.id,
          runner: "missing",
        }),
      ).rejects.toThrow('No agent "missing"');
    } finally {
      await kernel.stop();
    }
  });

  it("reads a repository's files without hanging on a pipe or an endless file", () => {
    // A cloned repository is anyone's to fill: these would block or fill the server if read.
    const d = gitRepo();
    symlinkSync("/dev/zero", join(d, "package.json"));
    execFileSync("mkfifo", [join(d, "Makefile")]);
    writeFileSync(join(d, "go.mod"), "module x");
    expect(guessTestCommand(d)?.command).toBe("go test ./...");
    const big = gitRepo();
    writeFileSync(join(big, "Makefile"), `${"#".repeat(2_000_000)}\ntest:\n\ttrue\n`);
    expect(guessTestCommand(big)).toBeUndefined();
  });

  it("fills the test command from the repository, and runs its guess when none is given", async () => {
    const dir = gitRepo();
    const at = (files: Record<string, string>) => {
      const d = gitRepo();
      for (const [f, body] of Object.entries(files)) writeFileSync(join(d, f), body);
      return guessTestCommand(d)?.command;
    };
    expect(guessTestCommand(dir)).toBeUndefined();
    expect(at({ "package.json": '{"scripts":{"test":"vitest"}}', "pnpm-lock.yaml": "" })).toBe("pnpm test");
    // npm init's placeholder fails on purpose: it is no test command.
    expect(at({ "package.json": '{"scripts":{"test":"echo \\"Error: no test specified\\" && exit 1"}}' })).toBeUndefined();
    expect(at({ "go.mod": "module x" })).toBe("go test ./...");
    expect(at({ "Cargo.toml": "" })).toBe("cargo test");
    expect(at({ Makefile: "build:\n\ttrue\ntest:\n\ttrue\n" })).toBe("make test");

    const { kernel, call } = await product(() => {});
    try {
      writeFileSync(join(dir, "go.mod"), "module x");
      const repo = await call("POST", "/repos", { path: dir });
      expect(await call("GET", `/presets/test-command?repoId=${repo.id}`)).toEqual({ guess: { command: "go test ./...", from: "go.mod" } });
      await call("POST", "/presets/solo/apply", { repoId: repo.id, runner: "scripted" });
      const workflows = await call<{ steps: { kind: string; command?: string }[] }[]>("GET", "/workflows");
      expect(workflows.flatMap((w) => w.steps).find((s) => s.kind === "check")?.command).toBe("go test ./...");
    } finally {
      await kernel.stop();
    }
  });

  it("switching takes the old Bots' and workflows' unread cards with them, but keeps changes to review", async () => {
    const { kernel, call } = await product(({ session, emit }) => {
      if (session.mode === "lead")
        emit({
          type: "text",
          text: "```json\n" + JSON.stringify({
            report: "Nothing has tests.",
            delegate: [{ title: "Add a test", task: "t", expectation: "e" }],
            decisions: [{ title: "Which runner?", detail: "d", options: [{ label: "vitest" }, { label: "jest" }] }],
          }) + "\n```",
        });
      else {
        writeFileSync(join(session.workdir, "t"), "1\n");
        emit({ type: "text", text: "done" });
      }
    });
    try {
      const repo = await call("POST", "/repos", { path: gitRepo() });
      await call("POST", "/presets/solo/apply", { repoId: repo.id, runner: "scripted", test: "exit 1" });
      const [bot] = await call<{ id: string }[]>("GET", "/bots");
      await call("POST", `/bots/${bot!.id}/wake`, {});
      const build = (await call<{ id: string; name: string }[]>("GET", "/workflows")).find((w) => w.name === "Build, check, approve")!;
      await call("POST", `/workflows/${build.id}/run`, { input: "go" });
      const open = async () => (await call<{ status: string; kind: string; title: string }[]>("GET", "/decisions")).filter((d) => d.status === "open");
      await until(async () => (await open()).length === 4);
      await call("POST", "/presets/platform/apply", { repoId: repo.id, runner: "scripted", test: "exit 1", replace: true });
      await until(async () => (await open()).length === 1);
      expect((await open())[0]).toMatchObject({ kind: "approve", title: "Review: Add a test" });
    } finally {
      await kernel.stop();
    }
  });

  it("files away matching reports, and never anything that asks you to decide", async () => {
    const { kernel, call } = await product(() => {});
    try {
      await expect(
        call("POST", "/needs-you-rules", { name: "Everything" }),
      ).rejects.toThrow("Say which words");
      const rule = await call("POST", "/needs-you-rules", {
        name: "Dreams",
        includes: "dream:",
      });
      // Raised as an integration raises it.
      const box: Inbox = (kernel as any).services.get("needs-you");
      expect(box).toBeTruthy();
      const read = box.add({
        kind: "read",
        title: "Dream: 2 insight(s)",
        detail: "",
      });
      const ask = box.add({
        kind: "approve",
        title: "Dream: adopt this?",
        detail: "",
      });
      const other = box.add({
        kind: "read",
        title: "Failed: build",
        detail: "",
      });
      const status = async (id: string) =>
        (await call("GET", "/decisions")).find((d: any) => d.id === id).status;
      await until(async () => (await status(read.id)) === "resolved");
      expect(await status(ask.id)).toBe("open");
      expect(await status(other.id)).toBe("open");
      expect(
        (await call("GET", "/needs-you-rules")).find(
          (r: any) => r.id === rule.id,
        ).quieted,
      ).toBe(1);
    } finally {
      await kernel.stop();
    }
  });
});
