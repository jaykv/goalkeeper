import type { Decision } from "@goalkeeper/sdk";
import { defineService } from "@goalkeeper/sdk/server";

import type { Source } from "./sources.ts";
export { SOURCES, type Source } from "./sources.ts";

/**
 * Files matching reports away as read. Only reports: a rule never answers anything that asks a
 * person to approve or choose, so nothing an agent wants done goes ahead because of one.
 */
export interface Rule {
  id: string;
  name: string;
  from: Source;
  /** Words the title, text or evidence must hold, case aside; empty matches every report from `from`. */
  includes: string;
  /** Who set it up: "you", or the preset that added it. */
  by?: string;
  createdAt: number;
  /** How many reports it has filed away, and when it last did. */
  quieted: number;
  lastAt?: number;
}

export type NewRule = Pick<Rule, "name" | "from" | "includes"> & {
  by?: string;
};

export interface Rules {
  list(): Rule[];
  add(rule: NewRule): Rule;
  remove(id: string): void;
  /** The rule that would file this decision away, if any. */
  match(
    decision: Pick<
      Decision,
      "kind" | "title" | "detail" | "botId" | "evidence"
    >,
  ): Rule | undefined;
}

export const RulesService = defineService<Rules>("needs-you-rules");
