/** What GET /outcomes answers: for each rule an agent is told, how changes went since it was written. */

/** k of n changes. */
export interface Count {
  k: number;
  n: number;
}

/** "thin": fewer than enough changes on one side to say anything. */
export type Call = 'more' | 'less' | 'same' | 'thin';

export type MetricId = 'gates' | 'approved' | 'measure' | 'lean';

export interface Metric {
  id: MetricId;
  label: string;
  /** Changes started after the rule was written, and those before. */
  after: Count;
  before: Count;
  call: Call;
}

export interface Subject {
  kind: 'principle' | 'taste' | 'brief';
  id: string;
  /** The rule's words, or the Bot's name for a brief. */
  text: string;
  /** When it was written: changes started from then on count as made under it. */
  since: number;
  /** Where a person edits it. */
  to: string;
  botId?: string;
  changes: { after: number; before: number };
  /** Only the outcomes something was recorded for. */
  metrics: Metric[];
}
