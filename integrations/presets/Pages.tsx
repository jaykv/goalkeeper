/**
 * Pick how you work, and everything that runs by itself is set up for it at once. Shown under
 * Settings, and offered by Get started as the quickest way to a first Bot and workflow.
 */
import { Link } from "react-router";
import { ago, Button, Card, field, Labeled, Problem } from "@goalkeeper/sdk/ui";
import { useApi, useSend } from "@goalkeeper/sdk/web";
import {
  Bot,
  Check,
  Database,
  GitFork,
  Inbox,
  LayoutDashboard,
  Palette,
  Server,
  User,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import type { Repo } from "../repos/api.ts";
import type { Applied } from "./api.ts";
import type { Preset } from "./presets.ts";

const ICONS: Record<string, LucideIcon> = {
  User,
  Server,
  Palette,
  Database,
  GitFork,
};

const SECTION_LABELS: Record<string, string> = {
  "needs-you": "Needs you",
  numbers: "Numbers",
  spend: "Spend",
  activity: "Activity",
  workflows: "Workflows",
  bots: "Bots",
};

interface Listed {
  presets: (Preset & { overview: { order: string[]; hidden: string[] } })[];
  applied: Applied | null;
}

interface Runner {
  id: string;
  label: string;
  unavailable: string | null;
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

const when = (trigger: Preset["workflows"][number]["trigger"]) => {
  if (trigger.kind === "manual") return "when you start it";
  if (trigger.kind === "schedule") {
    const m = trigger.everyMinutes;
    return m % 10080 === 0
      ? "every week"
      : m % 1440 === 0
        ? "every day"
        : m % 60 === 0
          ? `every ${m / 60} hours`
          : `every ${m} minutes`;
  }
  return (
    {
      "session.failed": "when a session fails",
      "session.finished": "when a session finishes",
      "change.merged": "after a change merges",
      "decision.answered": "when you answer something",
      "board.post": "on a board post",
      webhook: "when another service calls it",
    } as Record<string, string>
  )[trigger.event];
};

/** What the role's Overview will read, top to bottom. */
function OverviewSketch({ order }: { order: string[] }) {
  return (
    <ol className="space-y-1" aria-label="Overview, top to bottom">
      {order.map((id, i) => (
        <li key={id} className="flex items-center gap-2 text-xs">
          <span
            className={`h-2.5 rounded-sm ${id === "needs-you" ? "bg-[#257de0] dark:bg-[#338ced]" : "bg-foreground/20"}`}
            style={{ width: `${Math.max(28, 100 - i * 12)}%` }}
          />
          <span className="shrink-0 text-muted-foreground">
            {SECTION_LABELS[id] ?? id}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Details({ preset }: { preset: Listed["presets"][number] }) {
  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="space-y-3 text-sm">
        {preset.bots.length > 0 && (
          <div className="space-y-1">
            <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              <Bot size={12} /> Bots that own a goal
            </p>
            {preset.bots.map((b) => (
              <p key={b.name}>
                <span className="font-medium">{b.name}</span>{" "}
                <span className="text-muted-foreground">· {b.goal}</span>
              </p>
            ))}
          </div>
        )}
        {preset.workflows.length > 0 && (
          <div className="space-y-1">
            <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              <Workflow size={12} /> Workflows
            </p>
            {preset.workflows.map((w) => (
              <p key={w.name}>
                <span className="font-medium">{w.name}</span>{" "}
                <span className="text-muted-foreground">
                  · {when(w.trigger)}
                </span>
              </p>
            ))}
          </div>
        )}
        {preset.rules.length > 0 && (
          <div className="space-y-1">
            <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              <Inbox size={12} /> Filed away as read, never asked of you
            </p>
            <p className="text-muted-foreground">
              {preset.rules.map((r) => r.name).join(" · ")}
            </p>
          </div>
        )}
      </div>
      <div className="space-y-1">
        <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          <LayoutDashboard size={12} /> Your Overview
        </p>
        <OverviewSketch order={preset.overview.order} />
        <p className="text-xs text-muted-foreground">
          Opens on{" "}
          {preset.layout.start === "/needs-you" ? "Needs you" : "Overview"}.
        </p>
      </div>
    </div>
  );
}

export function PresetPicker() {
  const listed = useApi<Listed>("/presets", { interval: 10_000 });
  const repos = useApi<Repo[]>("/repos", { interval: false });
  const runners = useApi<Runner[]>("/runners", { interval: false });
  // Names for what a switch would remove, so you know exactly what goes.
  const botNames = useApi<{ id: string; name: string }[]>("/bots", { interval: false });
  const flowNames = useApi<{ id: string; name: string }[]>("/workflows", { interval: false });
  const [picked, setPicked] = useState<string>();
  const [repoId, setRepoId] = useState("");
  const [runner, setRunner] = useState("");
  // Empty until the person types: then the guess read from the repository shows instead.
  const [typed, setTest] = useState<string>();
  const chosenRepo = repoId || repos.data?.[0]?.id;
  const guessed = useApi<{ guess: { command: string; from: string } | null }>(
    `/presets/test-command?repoId=${chosenRepo}`,
    { interval: false, enabled: !!chosenRepo },
  );
  const guess = guessed.data?.guess;
  const test = typed ?? guess?.command ?? "npm test";
  const [layout, setLayout] = useState(true);
  const [replace, setReplace] = useState(true);
  const apply = useSend<string, Applied>((id) => [
    `/presets/${id}/apply`,
    "POST",
    {
      repoId: chosenRepo,
      runner: runner || undefined,
      test,
      layout,
      replace,
    },
  ]);
  const forget = useSend<boolean>((keep) => [
    `/presets/applied${keep ? "?keep=1" : ""}`,
    "DELETE",
  ]);

  const applied = listed.data?.applied;
  const presets = listed.data?.presets ?? [];
  const shown = presets.find((p) => p.id === (picked ?? applied?.presetId));
  const ready = runners.data?.filter((r) => !r.unavailable) ?? [];

  if (repos.data && !repos.data.length)
    return (
      <p className="text-sm text-muted-foreground">
        <Link to="/settings/repos" className="underline underline-offset-2 hover:text-foreground">Add a repository</Link> first: a preset's Bots and workflows work in one.
      </p>
    );

  return (
    <div className="space-y-3" data-testid="presets">
      {applied && (
        <Card className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm">
            <span className="font-medium">{applied.name}</span>{" "}
            <span className="text-muted-foreground">
              set up {ago(applied.at)}: {plural(applied.bots.length, "Bot")},{" "}
              {plural(applied.workflows.length, "workflow")},{" "}
              {plural(applied.rules.length, "rule")}
              {applied.skipped.length
                ? `; left out ${applied.skipped.join(", ")} (off)`
                : ""}
            </span>
          </p>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="ghost"
              disabled={forget.isPending}
              onClick={() => forget.mutate(true)}
              title="Forget the preset and keep everything it set up as your own"
            >
              Keep as my own
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={forget.isPending}
              onClick={() => forget.mutate(false)}
              title="Remove the Bots, workflows and rules it set up"
            >
              Remove its setup
            </Button>
          </div>
        </Card>
      )}
      <div
        className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3"
        role="radiogroup"
        aria-label="How you work"
      >
        {presets.map((p) => {
          const Icon = ICONS[p.icon] ?? User;
          const on = shown?.id === p.id;
          return (
            <button
              key={p.id}
              role="radio"
              aria-checked={on}
              onClick={() => setPicked(p.id)}
              className={`flex gap-2.5 rounded-xl border p-3 text-left transition-colors ${on ? "border-foreground bg-card" : "border-border hover:bg-card"}`}
            >
              <Icon size={16} className="mt-0.5 shrink-0" />
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-sm font-medium">
                  {p.name}
                  {applied?.presetId === p.id && (
                    <Check size={12} aria-label="in use" />
                  )}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {p.role}
                </span>
                <span className="mt-1 block text-xs text-muted-foreground">
                  {plural(p.bots.length, "Bot")} ·{" "}
                  {plural(p.workflows.length, "workflow")} ·{" "}
                  {plural(p.rules.length, "rule")}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {shown && (
        <Card className="space-y-4">
          <p className="text-sm">{shown.description}</p>
          <Details preset={shown} />
          <form
            className="space-y-3 border-t border-border pt-3"
            onSubmit={(e) => {
              e.preventDefault();
              apply.mutate(shown.id, { onSuccess: () => setPicked(undefined) });
            }}
          >
            <div className="grid gap-2 sm:grid-cols-3">
              <Labeled label="Repository">
                <select
                  className={field}
                  value={repoId || repos.data?.[0]?.id || ""}
                  onChange={(e) => setRepoId(e.target.value)}
                >
                  {repos.data?.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </Labeled>
              <Labeled label="Agent">
                <select
                  className={field}
                  value={runner || ready[0]?.id || ""}
                  onChange={(e) => setRunner(e.target.value)}
                >
                  {ready.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </Labeled>
              <Labeled label="Your test command">
                <input
                  className={field}
                  value={test}
                  onChange={(e) => setTest(e.target.value)}
                  aria-describedby="preset-test-from"
                />
                <span id="preset-test-from" className="block text-xs leading-snug text-muted-foreground">
                  {typed !== undefined
                    ? "Yours"
                    : guess
                      ? `Read from ${guess.from}`
                      : "A guess: nothing in the repository says how to run its tests"}
                </span>
              </Labeled>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={layout}
                onChange={(e) => setLayout(e.target.checked)}
              />
              Lay out my Overview for this role
            </label>
            {applied && applied.presetId !== shown.id && (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={replace}
                  onChange={(e) => setReplace(e.target.checked)}
                />
                Remove what {applied.name} set up (anything you made yourself
                stays)
              </label>
            )}
            {applied && applied.presetId !== shown.id && replace && (
              <p className="pl-6 text-xs text-muted-foreground" data-testid="preset-removes">
                Goes:{" "}
                {[
                  ...applied.bots.map((id) => botNames.data?.find((b) => b.id === id)?.name),
                  ...applied.workflows.map((id) => flowNames.data?.find((w) => w.id === id)?.name),
                ]
                  .filter(Boolean)
                  .map((name) => `“${name}”`)
                  .concat(
                    applied.rules.length ? [plural(applied.rules.length, "Needs you rule")] : [],
                  )
                  .join(", ") || "nothing it made is left"}
                .
              </p>
            )}
            <Problem error={apply.error} />
            <Button
              size="sm"
              variant="primary"
              type="submit"
              disabled={apply.isPending || !ready.length || !test.trim()}
            >
              {apply.isPending
                ? "Setting up…"
                : applied?.presetId === shown.id
                  ? `Set up ${shown.name} again`
                  : `Use ${shown.name}`}
            </Button>
            {!ready.length && (
              <p className="text-xs text-muted-foreground">
                Add a model first: the Bots need an agent.
              </p>
            )}
          </form>
        </Card>
      )}
    </div>
  );
}

export function Settings() {
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Start from how you work. A preset sets up the Bots, workflows and Needs
        you rules for your role, and lays out your Overview. Everything it makes
        is an ordinary Bot, workflow or rule you can change. Switch whenever
        your work changes.
      </p>
      <PresetPicker />
    </div>
  );
}
