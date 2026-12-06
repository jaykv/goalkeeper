/** What the guide's steps are called, shared by the page and the small parts that show everywhere. */
import { useApi } from '@goalkeeper/sdk/web';
import { Cpu, FolderGit2, GitPullRequest, Rocket } from 'lucide-react';
import type { ComponentType } from 'react';
import type { Onboarding, StepId } from './api.ts';

export const STEPS: Record<StepId, { title: string; blurb: string; icon: ComponentType<{ size?: number; className?: string }> }> = {
  host: {
    title: 'Connect a code host',
    blurb: 'Where your code lives and is reviewed. Agents push branches and open pull or merge requests there. They never merge on their own.',
    icon: GitPullRequest,
  },
  repo: {
    title: 'Add a repository',
    blurb: 'The code your agents work on. Each session works in its own copy, so nothing reaches your branches without you.',
    icon: FolderGit2,
  },
  model: {
    title: 'Choose a model',
    blurb: 'The agent that does the work, and what to try next when it is rate limited, down or slow.',
    icon: Cpu,
  },
  first: {
    title: 'Start something that runs itself',
    blurb: 'A Bot owns a goal and finds the work; a workflow runs the same steps each time. Both come to you only for decisions. A role preset sets up both for how you work.',
    icon: Rocket,
  },
};

export const SEEN = 'goalkeeper.onboarding.shown';

export const useOnboarding = (interval: number | false = 4000) => useApi<Onboarding>('/onboarding', { interval });
