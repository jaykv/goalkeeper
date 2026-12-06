/**
 * How to write a workflow, for agents: Keeper reads it, and so does the agent that composes one
 * from a description. The one place step kinds are described, so the two never drift apart.
 */
import { HTTP_METHODS, TESTS, type WorkflowAction } from './api.ts';
import { MAX_ROUNDS, MAX_STEPS } from './define.ts';

/** Without `actions`, it points to where they are listed instead. */
export function workflowGuide(actions?: WorkflowAction[]): string {
  return `A workflow: {name, repoId, projectId?, description?, notify: failures|always, trigger, steps}.
trigger: {kind: manual} | {kind: schedule, everyMinutes (5+)} | {kind: event, event: session.failed|session.finished|change.merged|decision.answered|board.post|webhook, match?}.
At most ${MAX_STEPS} steps in all. Each step is {kind, title, ...}; its id is made from its title unless you give one (letters, digits, dashes).

Steps that use a model:
- agent {prompt, readOnly?, runner?, model?, fallback?}: an agent's turn. Agent steps build one change together in the run's own session; readOnly looks without changing anything.

- decide {context, questions: {name: question}, runner?, model?}: a judgement without a turn. A look-only agent answers named questions about context (a template) with probabilities, and changes nothing. A question is {type: choice, instructions, options: {name: what it means}} | {type: score, instructions, levels: [lowest first]} | {type: boolean, instructions, criteria?: {true?, false?}}. Its output is {"answers": {name: …}}: a choice gives .choice and .probabilities, a score gives .score (the weighted level) and .probabilities, a boolean gives .probability that it is true. It never decides yes or no itself: follow it with a branch on a threshold, such as {{steps.judge.answers.risky.probability}} above 0.7.

Deterministic steps (no model; prefer these whenever the work is mechanical):
- run {command, onFail?: stop|continue}: a shell command in the work so far. What it prints is the output. It reads data as environment variables, never spliced into the command: $INPUT, $LAST, $STEP_<ID> (id upper-cased, dashes as _), $VAR_<NAME>.
- check {command, onFail: stop|fix|continue, attempts?}: a command that must pass (exit 0). fix hands a failure back to the agent and checks again.
- http {method: ${HTTP_METHODS.join('|')}, url, headers?, body?, onFail?: stop|continue}: calls a web address; the reply's body is the output. url, headers and body may use templates. Never this machine or its private network.
- set {values: {name: template}}: names values for later steps as {{vars.<name>}}. Also how to pick out or reshape data: {"title": "{{steps.fetch.items.0.title}}"}.
- branch {when: {value, is, to?}, then: [steps], else?: [steps]}: takes one path on a value, no agent deciding. is: ${Object.keys(TESTS).join('|')} (empty and not-empty take no to; above and below compare numbers).
- action {action, with: {field: template}}: something another integration does.${!actions ? ' GET /workflows/actions lists those on offer.' : actions.length ? ` On offer now:\n${actions.map(a => `  - ${a.id}: ${a.description} with {${a.fields.map(f => `${f.name}${f.required ? '' : '?'}`).join(', ')}}`).join('\n')}` : ' None is on offer now.'}

Steps for people and shape:
- approval {detail?, merge?}: waits for the person in Needs you. The only way a change is merged; inside a loop, no undoes the round.
- report {text, to: needs-you|artifact|board}: writes text somewhere people read it.
- parallel {branches: [[steps], [steps]], pick?: measure|you, measure? {command, direction: up|down}}: 2 to 6 branches at once; with pick, the winner's change joins the workflow's own.
- repeat {steps, measure: {command, direction: up|down}, rounds (1-${MAX_ROUNDS}), patience?}: hillclimbing; rounds that do not beat the measure are undone.
Inside parallel, repeat and branch paths, any step but parallel and repeat.

Templates, in prompts, text, http fields, set values and branch conditions: {{input}} (what the run was started with), {{last}} (the step before's output), {{steps.<id>}}, {{vars.<name>}}, and in a repeat {{round}} and {{best}}. When a value is JSON, go into it by path: {{last.items.0.name}}, {{steps.fetch.length}}. A path with nothing there is empty.

Wiring: each step's output is there for every later step, so connect them by naming it: an agent prompt "Summarise these issues:\\n{{steps.fetch}}", a branch on "{{steps.count}}" above "0". Do not leave the person to connect anything.`;
}
