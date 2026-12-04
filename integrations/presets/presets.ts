/**
 * A preset is a way of working for a role or team, as data: the Bots that own its standing goals, the
 * workflows it repeats, what Needs you files away for it, and how its Overview is laid out. Applying
 * one makes ordinary Bots, workflows and rules; each is yours to change or remove afterwards.
 */
import type { NewBot } from "../bots/api.ts";
import type { NewRule } from "../needs-you-rules/api.ts";
import type { Workflow } from "../workflows/api.ts";

/** Stands for the person's own test command wherever a preset needs one. */
export const TEST = "$TEST";

/** The Overview's sections, as the Overview names them in its layout area. */
export const OVERVIEW_AREA = "page:overview";
export const OVERVIEW_SECTIONS = [
  "needs-you",
  "numbers",
  "spend",
  "activity",
  "workflows",
  "bots",
] as const;
type Section = (typeof OVERVIEW_SECTIONS)[number];

export type BotPlan = Omit<NewBot, "repoId" | "runner" | "projectId">;
export type WorkflowPlan = Pick<
  Workflow,
  "name" | "description" | "trigger" | "steps" | "notify"
>;

export interface Preset {
  id: string;
  name: string;
  /** Who it is for, in a few words. */
  role: string;
  description: string;
  /** A lucide icon name. */
  icon: string;
  bots: BotPlan[];
  workflows: WorkflowPlan[];
  rules: Omit<NewRule, "by">[];
  layout: {
    /** The page opened first. */
    start: string;
    /** The Overview's sections in the order this role reads them; those left out are hidden. */
    overview: Section[];
  };
}

const HOUR = 60;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

const quietIdleBots = {
  name: "Bots with nothing to do",
  from: "bot",
  includes: "Nothing worth doing right now",
} as const;
const quietDreams = {
  name: "Dream insights",
  from: "any",
  includes: "Dream:",
} as const;
const quietFinished = {
  name: "Workflows that finished fine",
  from: "workflow",
  includes: "finished",
} as const;

const keepGreen: BotPlan = {
  name: "Keep it green",
  goal: "The tests keep passing and the build stays healthy as the code changes.",
  measure: `\`${TEST}\` passes on the default branch.`,
  may: "Fix failing or flaky tests, and small build breakages.",
  askFirst: "Deleting or skipping a test, or changing what a test checks.",
  investigators: 0,
  intervalMinutes: 4 * HOUR,
};

export const PRESETS: Preset[] = [
  {
    id: "solo",
    name: "Solo developer",
    role: "One person, one or a few repositories",
    description:
      "A Bot keeps the build green, failures are looked into on their own, and any change you describe is built, tested and handed to you to merge.",
    icon: "User",
    bots: [keepGreen],
    workflows: [
      {
        name: "Build, check, approve",
        description:
          "Describe a change; it is built, your tests must pass, and you approve the merge.",
        trigger: { kind: "manual" },
        notify: "failures",
        steps: [
          {
            id: "build",
            kind: "agent",
            title: "Build it",
            prompt: "{{input}}",
          },
          {
            id: "tests",
            kind: "check",
            title: "Tests pass",
            command: TEST,
            onFail: "fix",
            attempts: 2,
          },
          {
            id: "approve",
            kind: "approval",
            title: "Merge the change",
            merge: true,
          },
        ],
      },
      {
        name: "Look into failures",
        description:
          "When a session fails, an agent finds out why and tells you, changing nothing.",
        trigger: { kind: "event", event: "session.failed" },
        notify: "failures",
        steps: [
          {
            id: "why",
            kind: "agent",
            title: "Find the cause",
            prompt:
              "This failed:\n{{input}}\n\nFind out why. Change nothing; say what you found and what would fix it.",
            readOnly: true,
          },
          {
            id: "tell",
            kind: "report",
            title: "Tell me",
            text: "{{steps.why}}",
            to: "needs-you",
          },
        ],
      },
    ],
    rules: [quietIdleBots, quietDreams],
    layout: {
      start: "/needs-you",
      overview: [
        "needs-you",
        "activity",
        "workflows",
        "bots",
        "numbers",
        "spend",
      ],
    },
  },
  {
    id: "platform",
    name: "Platform and SRE",
    role: "Keeping builds, dependencies and services healthy",
    description:
      "Incidents from your alerting are triaged the moment they arrive, dependencies are kept current every week, and a Bot hunts flaky tests. You see the state of things first.",
    icon: "Server",
    bots: [
      keepGreen,
      {
        name: "Flaky test hunter",
        goal: "Tests give the same answer every run: nothing passes on a retry that failed the first time.",
        measure: `\`${TEST}\` passes three runs in a row on the default branch.`,
        may: "Make tests deterministic: fix timing, ordering and shared state.",
        askFirst:
          "Changing the code under test, or retrying a test automatically.",
        investigators: 1,
        intervalMinutes: DAY,
      },
    ],
    workflows: [
      {
        name: "Triage an incident",
        description:
          "Point your alerting at its webhook. An agent reads the alert against the code and recent changes and tells you what it thinks happened.",
        trigger: { kind: "event", event: "webhook" },
        notify: "failures",
        steps: [
          {
            id: "triage",
            kind: "agent",
            title: "Find the likely cause",
            prompt:
              "An alert fired:\n{{input}}\n\nUsing the code and its recent history, say what most likely caused it, how sure you are, and the smallest safe fix. Change nothing.",
            readOnly: true,
          },
          {
            id: "tell",
            kind: "report",
            title: "Incident triage",
            text: "{{steps.triage}}",
            to: "needs-you",
          },
        ],
      },
      {
        name: "Keep dependencies current",
        description:
          "Each week an agent updates dependencies, your tests must pass, and you approve the merge.",
        trigger: { kind: "schedule", everyMinutes: WEEK },
        notify: "failures",
        steps: [
          {
            id: "update",
            kind: "agent",
            title: "Update dependencies",
            prompt:
              "Update this project’s dependencies to their latest compatible versions. Skip any major version that needs code changes and list them instead.",
          },
          {
            id: "tests",
            kind: "check",
            title: "Tests pass",
            command: TEST,
            onFail: "fix",
            attempts: 2,
          },
          {
            id: "approve",
            kind: "approval",
            title: "Merge the updates",
            merge: true,
          },
        ],
      },
      {
        name: "Look into failures",
        description:
          "When a session fails, an agent finds out why and tells you, changing nothing.",
        trigger: { kind: "event", event: "session.failed" },
        notify: "failures",
        steps: [
          {
            id: "why",
            kind: "agent",
            title: "Find the cause",
            prompt:
              "This failed:\n{{input}}\n\nFind out why. Change nothing; say what you found and what would fix it.",
            readOnly: true,
          },
          {
            id: "tell",
            kind: "report",
            title: "Tell me",
            text: "{{steps.why}}",
            to: "needs-you",
          },
        ],
      },
    ],
    rules: [quietIdleBots, quietDreams, quietFinished],
    layout: {
      start: "/overview",
      overview: [
        "needs-you",
        "numbers",
        "activity",
        "workflows",
        "bots",
        "spend",
      ],
    },
  },
  {
    id: "product",
    name: "Product and design",
    role: "Shaping what people see and use",
    description:
      "Try an idea two ways at once and pick the one you like, keep the interface consistent and accessible, and get a weekly note on what changed for people.",
    icon: "Palette",
    bots: [
      {
        name: "Interface polish",
        goal: "The interface is consistent, accessible and free of rough edges people would notice.",
        measure:
          "Fewer inconsistencies and accessibility problems each week, with tests still passing.",
        may: "Fix spacing, wording, contrast, labels and keyboard access, one small change at a time.",
        askFirst:
          "Changing a flow, removing anything, or a change larger than a screen.",
        investigators: 0,
        intervalMinutes: DAY,
      },
    ],
    workflows: [
      {
        name: "Prototype two ways",
        description:
          "Describe an idea; two agents build it differently, you pick the one you like, and approve the merge.",
        trigger: { kind: "manual" },
        notify: "failures",
        steps: [
          {
            id: "try",
            kind: "parallel",
            title: "Try it two ways",
            pick: "you",
            branches: [
              [
                {
                  id: "simple",
                  kind: "agent",
                  title: "The simplest version",
                  prompt:
                    "Build the simplest version of this that someone could use today:\n{{input}}",
                },
              ],
              [
                {
                  id: "bold",
                  kind: "agent",
                  title: "A bolder version",
                  prompt:
                    "Build a bolder, more polished take on this, still small enough to review:\n{{input}}",
                },
              ],
            ],
          },
          {
            id: "tests",
            kind: "check",
            title: "Tests pass",
            command: TEST,
            onFail: "fix",
            attempts: 2,
          },
          {
            id: "approve",
            kind: "approval",
            title: "Merge the one you picked",
            merge: true,
          },
        ],
      },
      {
        name: "What changed for people",
        description:
          "Each week, a short note in plain words on what changed that people would notice.",
        trigger: { kind: "schedule", everyMinutes: WEEK },
        notify: "failures",
        steps: [
          {
            id: "notes",
            kind: "agent",
            title: "Read the week’s changes",
            prompt:
              "Read the changes merged in the last seven days. Write a short note, in plain words for people who use the product, on what changed for them. Leave out internal changes. Change nothing.",
            readOnly: true,
          },
          {
            id: "doc",
            kind: "report",
            title: "What changed this week",
            text: "{{steps.notes}}",
            to: "artifact",
          },
        ],
      },
    ],
    rules: [quietIdleBots, quietDreams, quietFinished],
    layout: {
      start: "/needs-you",
      overview: ["needs-you", "workflows", "bots", "activity"],
    },
  },
  {
    id: "data",
    name: "Data team",
    role: "Pipelines, models and the data they produce",
    description:
      "Failed jobs from your scheduler are looked into and fixed for you to approve, a Bot keeps data checks passing, and a model metric is climbed round by round, keeping only what helps.",
    icon: "Database",
    bots: [
      {
        name: "Pipeline guardian",
        goal: "Pipelines run, and the data checks and tests that guard them keep passing.",
        measure: `\`${TEST}\` passes on the default branch.`,
        may: "Fix broken transformations, schema drift and failing data tests.",
        askFirst:
          "Changing a table’s schema, dropping data, or loosening a check.",
        investigators: 1,
        intervalMinutes: 6 * HOUR,
      },
    ],
    workflows: [
      {
        name: "Fix a failed job",
        description:
          "Point your scheduler’s failure alert at its webhook. An agent fixes the job, your tests must pass, and you approve the merge.",
        trigger: { kind: "event", event: "webhook" },
        notify: "failures",
        steps: [
          {
            id: "fix",
            kind: "agent",
            title: "Find and fix the cause",
            prompt:
              "A job failed:\n{{input}}\n\nFind the cause in the code and fix it. Do not loosen a data check to make it pass.",
          },
          {
            id: "tests",
            kind: "check",
            title: "Tests pass",
            command: TEST,
            onFail: "fix",
            attempts: 2,
          },
          {
            id: "approve",
            kind: "approval",
            title: "Merge the fix",
            merge: true,
          },
        ],
      },
      {
        name: "Climb a model metric",
        description:
          "Round after round, an agent tries to improve a number your evaluation prints; rounds that do not help are undone. Set the measure to your evaluation, then give it a nightly schedule.",
        trigger: { kind: "manual" },
        notify: "failures",
        steps: [
          {
            id: "climb",
            kind: "repeat",
            title: "Improve the metric",
            rounds: 5,
            patience: 2,
            measure: { command: "echo 0", direction: "up" },
            steps: [
              {
                id: "try",
                kind: "agent",
                title: "Try one improvement",
                prompt:
                  "Make one focused change that should improve the evaluation metric. {{input}}",
              },
            ],
          },
          {
            id: "approve",
            kind: "approval",
            title: "Merge what held",
            merge: true,
          },
        ],
      },
    ],
    rules: [quietIdleBots, quietDreams],
    layout: {
      start: "/overview",
      overview: [
        "needs-you",
        "workflows",
        "numbers",
        "activity",
        "bots",
        "spend",
      ],
    },
  },
  {
    id: "maintainer",
    name: "Open-source maintainer",
    role: "A project others depend on and contribute to",
    description:
      "Every week three agents review the code from different angles, a Bot keeps the build green, and anything that merges is checked that it did not break the docs.",
    icon: "GitFork",
    bots: [keepGreen],
    workflows: [
      {
        name: "Review from three angles",
        description:
          "Each week, three agents read the code at once, for security, speed and clarity, and their findings become one document.",
        trigger: { kind: "schedule", everyMinutes: WEEK },
        notify: "failures",
        steps: [
          {
            id: "look",
            kind: "parallel",
            title: "Look from three angles",
            branches: [
              [
                {
                  id: "security",
                  kind: "agent",
                  title: "Security",
                  prompt:
                    "Find the most serious security weakness in this code. Change nothing.",
                  readOnly: true,
                },
              ],
              [
                {
                  id: "speed",
                  kind: "agent",
                  title: "Speed",
                  prompt:
                    "Find the slowest path that matters to people. Change nothing.",
                  readOnly: true,
                },
              ],
              [
                {
                  id: "clarity",
                  kind: "agent",
                  title: "Clarity",
                  prompt:
                    "Find the code hardest to change safely. Change nothing.",
                  readOnly: true,
                },
              ],
            ],
          },
          {
            id: "doc",
            kind: "report",
            title: "Write it up",
            text: "# Review\n\n{{steps.look}}",
            to: "artifact",
          },
        ],
      },
      {
        name: "Docs still match",
        description:
          "After a change merges, an agent checks the README and docs still describe what the code does, and proposes fixes for you to approve.",
        trigger: { kind: "event", event: "change.merged" },
        notify: "failures",
        steps: [
          {
            id: "docs",
            kind: "agent",
            title: "Bring the docs up to date",
            prompt:
              "This merged:\n{{input}}\n\nIf the README or docs no longer match what the code does, fix them. If they still match, change nothing.",
          },
          {
            id: "approve",
            kind: "approval",
            title: "Merge the docs fix",
            merge: true,
          },
        ],
      },
    ],
    rules: [quietIdleBots, quietDreams],
    layout: {
      start: "/needs-you",
      overview: ["needs-you", "activity", "workflows", "bots", "numbers"],
    },
  },
];

/** The preset's Overview choice, as the layout's order and hidden lists. */
export const overviewLayout = (preset: Preset) => ({
  order: [...preset.layout.overview],
  hidden: OVERVIEW_SECTIONS.filter((s) => !preset.layout.overview.includes(s)),
});

/** Puts the person's own test command in place of `$TEST`. */
export function fill<T>(value: T, test: string): T {
  return JSON.parse(
    JSON.stringify(value).split(TEST).join(JSON.stringify(test).slice(1, -1)),
  );
}
