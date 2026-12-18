import { ago, Button, Card, field, Labeled, Problem } from "@goalkeeper/sdk/ui";
import { useApi, useSend } from "@goalkeeper/sdk/web";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router";
import type { NewRule, Rule } from "./api.ts";
import { SOURCES } from "./sources.ts";
import { ruleMatches } from "./match.ts";
import type { Decision } from "@goalkeeper/sdk";

export function Rules() {
  const rules = useApi<Rule[]>("/needs-you-rules", { interval: 10_000 });
  const add = useSend<NewRule>((rule) => ["/needs-you-rules", "POST", rule]);
  const remove = useSend<string>((id) => [`/needs-you-rules/${id}`, "DELETE"]);
  // Started from a report in Needs you ("File reports like this away"): filled in from it, for you to narrow.
  const [params] = useSearchParams();
  const from = params.get("from");
  const [draft, setDraft] = useState<NewRule>({
    name: params.get("name") ?? "",
    from: from && from in SOURCES ? (from as NewRule["from"]) : "workflow",
    includes: params.get("includes") ?? "",
  });
  // What the rule being written would have filed, from the reports you actually got: you see
  // its reach before you add it.
  const decisions = useApi<Decision[]>("/decisions", { interval: false });
  const recent = (decisions.data ?? []).filter((d) => d.kind === "read" && d.createdAt > Date.now() - 30 * 24 * 60 * 60_000);
  const caught = draft.name.trim() || draft.includes.trim() ? recent.filter((d) => ruleMatches(draft, d)) : [];
  return (
    <div className="space-y-3" data-testid="needs-you-rules">
      <p className="text-sm text-muted-foreground">
        Reports you would only skim are filed away as read, so Needs you holds
        what is yours to decide. They stay in its history. A rule never answers
        anything that asks you to approve or choose.
      </p>
      {!!rules.data?.length && (
      <Card className="divide-y divide-border !p-0">
      {rules.data?.map((rule) => (
        <div key={rule.id} className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0 text-sm">
            <p className="font-medium">{rule.name}</p>
            <p className="text-xs text-muted-foreground">
              Reports from {rule.from === 'any' ? 'anything' : SOURCES[rule.from].replace(/^A /, 'a ')}
              {rule.includes ? ` that say “${rule.includes}”` : ""}
              {rule.by ? ` · set up by ${rule.by}` : ""} · filed{" "}
              {rule.quieted || 0}
              {rule.lastAt ? `, last ${ago(rule.lastAt)}` : ""}
            </p>
          </div>
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Remove ${rule.name}`}
            disabled={remove.isPending}
            onClick={() => remove.mutate(rule.id)}
          >
            <Trash2 size={14} />
          </Button>
        </div>
      ))}
      </Card>
      )}
      <form
        className="grid gap-2 sm:grid-cols-[2fr_minmax(9rem,1fr)_2fr_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate(draft, {
            onSuccess: () =>
              setDraft({ name: "", from: draft.from, includes: "" }),
          });
        }}
      >
        <Labeled label="Name">
          <input
            className={field}
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            placeholder="Nightly reports"
          />
        </Labeled>
        <Labeled label="From">
          <select
            className={field}
            value={draft.from}
            onChange={(e) =>
              setDraft({ ...draft, from: e.target.value as NewRule["from"] })
            }
          >
            {Object.entries(SOURCES).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </Labeled>
        <Labeled label="That say">
          <input
            className={field}
            value={draft.includes}
            onChange={(e) => setDraft({ ...draft, includes: e.target.value })}
            placeholder="finished"
          />
        </Labeled>
        <Button
          size="sm"
          variant="primary"
          type="submit"
          disabled={!draft.name.trim() || add.isPending}
        >
          Add rule
        </Button>
      </form>
      {params.get("includes") && (
        <p className="text-xs text-muted-foreground">
          Filled in from the report you were reading. Shorten “That say” to the words every report like it shares.
        </p>
      )}
      {(draft.name.trim() || draft.includes.trim()) && decisions.data && (
        <p className="text-xs text-muted-foreground" data-testid="rule-preview">
          {caught.length
            ? `Would have filed ${caught.length} of your ${recent.length} reports from the last 30 days: ${caught
                .slice(0, 3)
                .map((d) => `“${d.title}”`)
                .join(", ")}${caught.length > 3 ? ", …" : ""}`
            : `Would not have filed any of your ${recent.length} reports from the last 30 days.`}
        </p>
      )}
      <Problem error={add.error} />
    </div>
  );
}
