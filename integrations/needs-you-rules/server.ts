import type { Decision } from "@goalkeeper/sdk";
import type { ServerSetup } from "@goalkeeper/sdk/server";
import { DecisionHook, InboxService } from "../needs-you/api.ts";
import { StoreService } from "../store/api.ts";
import { RulesService } from "./api.ts";
import { check, createRules } from "./service.ts";

const setup: ServerSetup = (ctx) => {
  const inbox = ctx.use(InboxService);
  const rules = createRules(ctx.use(StoreService));
  ctx.provide(RulesService, rules);

  // Ahead of anything that would tell a person about it, so a filed-away report pings no one.
  ctx.after(
    DecisionHook,
    async (decision: Decision) => {
      const rule = rules.match(decision);
      if (!rule || decision.status !== "open") return;
      const resolved = await inbox.resolve(decision.id, "ack");
      rules.counted(rule.id);
      // Later handlers are given this same decision: they see it settled.
      Object.assign(decision, resolved);
    },
    { priority: -10 },
  );

  ctx.route("GET", "/needs-you-rules", () => rules.list());
  ctx.route("POST", "/needs-you-rules", ({ body }) => rules.add(check(body)));
  ctx.route("DELETE", "/needs-you-rules/:id", ({ params }) =>
    rules.remove(params.id!),
  );
};
export default setup;
