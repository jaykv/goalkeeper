/** A choice an agent reached where the person's judgment changes the result. */
export interface Fork {
  id: string;
  sessionId: string;
  repoId: string;
  projectId?: string;
  botId?: string;
  question: string;
  /** Why it matters, in the agent's words. */
  why?: string;
  options: { id: string; label: string; tradeoff?: string }[];
  /** The option the agent would pick on its own. */
  lean: string;
  because?: string;
  decisionId?: string;
  answer?: {
    /** An option id, or absent when the person answered in their own words. */
    optionId?: string;
    words?: string;
    /** The person passed: the agent goes with its lean. */
    passed?: boolean;
    /** The person picked something other than the agent's lean. */
    differed: boolean;
    at: number;
  };
  /** The agent has been told the answer. */
  delivered?: boolean;
  /** The taste entry this answer became. */
  tasteId?: string;
  createdAt: number;
}

/** One of the person's own leanings. */
export interface Taste {
  id: string;
  text: string;
  /** A default organization principle this leans away from. Never a locked one. */
  leansAway?: string;
  fromFork?: string;
  createdAt: number;
}

export type AskLevel = 'often' | 'sometimes' | 'rarely';
export const ASK_LEVELS: AskLevel[] = ['often', 'sometimes', 'rarely'];

export interface TasteSettings {
  id: 'settings';
  asks: AskLevel;
}

const ASKING: Record<AskLevel, string> = {
  often: 'They like to steer: ask at any choice a thoughtful colleague would mention, including naming, structure and UX details.',
  sometimes: 'Ask at choices with real trade-offs that would be costly to undo: data models, public interfaces, libraries, architecture, behaviour users see.',
  rarely: 'They prefer you decide: ask only when a choice is hard to undo and the trade-offs are close. Otherwise take your lean and say so in your summary.',
};

/** What the person's own agents are told: their taste, then how to ask at a fork. */
export function tasteBrief(tastes: Taste[], asks: AskLevel, principleText: (id: string) => string | undefined, forkTools: boolean): string {
  const lines = tastes.map(t => {
    const away = t.leansAway && principleText(t.leansAway);
    return away ? `- ${t.text} (they lean away from the organization default "${away}")` : `- ${t.text}`;
  });
  const parts: string[] = [];
  if (lines.length) {
    parts.push(
      '# The person you work for',
      'Their own leanings. They win over the organization’s default principles and this codebase’s conventions, never over a locked rule.',
      ...lines,
    );
  }
  if (forkTools) {
    parts.push(
      '## Forks: ask where their judgment changes the result',
      `When you reach a choice where reasonable people would go different ways, call fork_ask with 2 to 4 options, a one-line trade-off for each, and the one you lean to and why. ${ASKING[asks]}`,
      'Do not ask what tests, the rules above or their taste already settle. After asking, keep working on whatever does not depend on the answer, and call fork_check before you build on that choice. If nothing else is left, end your turn saying which fork you are waiting on: the answer arrives as their next message.',
    );
  }
  return parts.join('\n');
}

/** The words the agent reads once the person has answered. */
export function answerText(fork: Fork): string {
  const a = fork.answer!;
  const lean = fork.options.find(o => o.id === fork.lean)?.label ?? fork.lean;
  if (a.passed) return `Fork “${fork.question}”: they left it to you. Go with your lean, “${lean}”.`;
  if (a.optionId) {
    const picked = fork.options.find(o => o.id === a.optionId)?.label ?? a.optionId;
    return a.differed ? `Fork “${fork.question}”: they chose “${picked}”, not your lean “${lean}”. Build it that way.` : `Fork “${fork.question}”: they agree, “${picked}”.`;
  }
  return `Fork “${fork.question}”: in their words: ${a.words}`;
}

/** What the person picked, in a line, for keeping as taste. */
export function pickedLabel(fork: Fork): string {
  const a = fork.answer;
  if (!a) return '';
  if (a.passed) return fork.options.find(o => o.id === fork.lean)?.label ?? '';
  return a.optionId ? (fork.options.find(o => o.id === a.optionId)?.label ?? '') : (a.words ?? '');
}

/** How the person's answers compare with the agents' leans: the part of the work only they added. */
export function fingerprint(forks: Fork[]) {
  const answered = forks.filter(f => f.answer && !f.answer.passed);
  const differed = answered.filter(f => f.answer!.differed).length;
  return {
    asked: forks.length,
    open: forks.filter(f => !f.answer).length,
    answered: answered.length,
    passed: forks.filter(f => f.answer?.passed).length,
    differed,
    kept: forks.filter(f => f.tasteId).length,
    /** null until there is something to compare. */
    share: answered.length ? differed / answered.length : null,
  };
}
