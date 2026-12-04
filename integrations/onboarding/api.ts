/** One thing a new setup needs before agents can work on their own. */
export type StepId = 'host' | 'repo' | 'model' | 'first';

export interface StepState {
  id: StepId;
  done: boolean;
  /** The person chose to go on without it. */
  skipped: boolean;
  /** What is in place, such as "Signed in to GitHub as jay". */
  detail?: string;
}

export interface Onboarding {
  steps: StepState[];
  /** Every step done or skipped. */
  complete: boolean;
  /** Closed by the person; the guide is still under Settings → Get started. */
  dismissed: boolean;
  /** Nothing set up yet: no repository and no session. The first visit goes to the guide. */
  fresh: boolean;
}
