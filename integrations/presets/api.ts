/** What applying a preset made, so switching to another can take it away again. */
export interface Applied {
  id: "current";
  presetId: string;
  name: string;
  at: number;
  repoId: string;
  bots: string[];
  workflows: string[];
  rules: string[];
  /** The theme it laid out, if Themes is on. */
  themeId?: string;
  /** Parts of the preset left out because their integration is off. */
  skipped: string[];
}

export { fill, PRESETS, TEST, type BotPlan, type Preset, type WorkflowPlan } from './presets.ts';
export { guessTestCommand } from './test-command.ts';
