import { randomUUID } from "node:crypto";
import { HttpError } from "@goalkeeper/sdk/server";
import type { Store } from "../store/api.ts";
import type { NewRule, Rule, Rules } from "./api.ts";
import { SOURCES, type Source } from "./sources.ts";

const fromWorkflow = (evidence: { label: string }[]) =>
  evidence.some((e) => e.label === "Workflow" || e.label === "Started");

export function check(body: any): NewRule {
  const name = String(body?.name ?? "").trim();
  if (!name || name.length > 80)
    throw new HttpError(400, "name: 1 to 80 characters");
  const from = (body?.from ?? "any") as Source;
  if (!(from in SOURCES))
    throw new HttpError(400, `from: ${Object.keys(SOURCES).join(", ")}`);
  const includes = String(body?.includes ?? "").trim();
  if (includes.length > 120)
    throw new HttpError(400, "includes: at most 120 characters");
  // A rule that would file away every report from anywhere hides too much to be a choice.
  if (from === "any" && !includes)
    throw new HttpError(
      400,
      "Say which words to match, or pick where the reports come from",
    );
  const by = typeof body?.by === "string" ? body.by.slice(0, 60) : undefined;
  return { name, from, includes, by };
}

export function createRules(
  store: Store,
): Rules & { counted(id: string): void } {
  const rules = store.collection<Rule>("needs-you-rules");
  return {
    list: () => rules.all().sort((a, b) => a.createdAt - b.createdAt),
    add: (input) =>
      rules.put({
        ...check(input),
        id: randomUUID().slice(0, 8),
        createdAt: Date.now(),
        quieted: 0,
      }),
    remove: (id) => rules.delete(id),
    match(decision) {
      if (decision.kind !== "read") return undefined;
      const text = [
        decision.title,
        decision.detail ?? "",
        ...(decision.evidence ?? []).map((e) => e.value),
      ]
        .join("\n")
        .toLowerCase();
      return rules.all().find((rule) => {
        if (rule.from === "bot" && !decision.botId) return false;
        if (rule.from === "workflow" && !fromWorkflow(decision.evidence ?? []))
          return false;
        return !rule.includes || text.includes(rule.includes.toLowerCase());
      });
    },
    counted(id) {
      const rule = rules.get(id);
      if (rule)
        rules.put({
          ...rule,
          quieted: (rule.quieted ?? 0) + 1,
          lastAt: Date.now(),
        });
    },
  };
}
