/** Who raised a report, as far as a rule can tell. */
export const SOURCES = {
  any: "Anything",
  bot: "A Bot",
  workflow: "A workflow",
} as const;
export type Source = keyof typeof SOURCES;
