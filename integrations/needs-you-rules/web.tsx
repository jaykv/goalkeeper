import { ago, Button, Card, field, Labeled, Problem } from "@goalkeeper/sdk/ui";
import { defineWebIntegration, useApi, useSend } from "@goalkeeper/sdk/web";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import type { NewRule, Rule } from "./api.ts";
import { SOURCES } from "./sources.ts";

function Rules() {
  const rules = useApi<Rule[]>("/needs-you-rules", { interval: 10_000 });
  const add = useSend<NewRule>((rule) => ["/needs-you-rules", "POST", rule]);
  const remove = useSend<string>((id) => [`/needs-you-rules/${id}`, "DELETE"]);
  const [draft, setDraft] = useState<NewRule>({
    name: "",
    from: "workflow",
    includes: "",
  });
  return (
    <div className="space-y-3" data-testid="needs-you-rules">
      <p className="text-sm text-muted-foreground">
        Reports you would only skim are filed away as read, so Needs you holds
        what is yours to decide. They stay in its history. A rule never answers
        anything that asks you to approve or choose.
      </p>
      {rules.data?.map((rule) => (
        <Card key={rule.id} className="flex items-center justify-between gap-3">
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
        </Card>
      ))}
      <form
        className="grid gap-2 sm:grid-cols-[2fr_1fr_2fr_auto] sm:items-end"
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
      <Problem error={add.error} />
    </div>
  );
}

export default defineWebIntegration({
  settings: [
    {
      id: "needs-you-rules",
      label: "Needs you rules", group: 'You',
      order: 1.9,
      Component: Rules,
    },
  ],
});
