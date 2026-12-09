/**
 * Finds, for test/person-only.test.ts, every place in the server code that merges, pushes or answers a
 * Needs you decision, and says what lets it happen.
 */
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { files } from './boundaries.ts';
import { root } from './helpers.ts';

/** What may stand between a power and the agent: a person's request, or a person's approval. */
type Guard = 'route' | 'approval' | 'none';

interface Power {
  /** "integrations/x/server.ts › name" */
  where: string;
  does: 'merge' | 'push' | 'resolve' | 'request';
  /** The source of the call, shortened. */
  call: string;
  guard: Guard;
  /** For `route`: the route a person calls, such as "POST /decisions/:id". */
  route?: string;
  /** For `resolve`: every answer it may give, when each is written out; undefined when one is not. */
  answers?: string[];
  /** For `request`: the method, when it is written out. */
  method?: string;
}

const text = (node: ts.Node, source: ts.SourceFile) => node.getText(source).replace(/\s+/g, ' ');
const literal = (node: ts.Node | undefined) => (node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : undefined);

/** The name of the function or method a node sits in, for a stable, readable place. */
function owner(node: ts.Node, source: ts.SourceFile): string {
  for (let at: ts.Node | undefined = node.parent; at; at = at.parent) {
    if ((ts.isFunctionDeclaration(at) || ts.isMethodDeclaration(at) || ts.isMethodSignature(at)) && at.name) return at.name.getText(source);
    if (ts.isPropertyAssignment(at) && (ts.isArrowFunction(at.initializer) || ts.isFunctionExpression(at.initializer))) return at.name.getText(source);
    if (ts.isVariableDeclaration(at) && at.initializer && (ts.isArrowFunction(at.initializer) || ts.isFunctionExpression(at.initializer))) return at.name.getText(source);
    if (ts.isCallExpression(at)) {
      const callee = text(at.expression, source);
      const first = literal(at.arguments[0]);
      if (/(^|\.)route$/.test(callee)) return `${first} ${literal(at.arguments[1])}`;
      if (/(^|\.)(registerAction|after|before)$/.test(callee)) return `${callee.split('.').pop()} ${first ?? text(at.arguments[0]!, source)}`;
    }
  }
  return '(top level)';
}

/**
 * What lets a power happen, by where its call sits: inside a route a person calls (not a GET), or inside
 * the action a Needs you card runs once a person approves it.
 */
function guard(node: ts.Node, source: ts.SourceFile): { guard: Guard; route?: string } {
  for (let at: ts.Node | undefined = node.parent; at; at = at.parent) {
    if (!ts.isCallExpression(at)) continue;
    const callee = text(at.expression, source);
    if (/(^|\.)registerAction$/.test(callee)) return { guard: 'approval' };
    const method = literal(at.arguments[0]);
    if (/^ctx\.route$/.test(callee) && method !== 'GET') return { guard: 'route', route: `${method} ${literal(at.arguments[1])}` };
  }
  return { guard: 'none' };
}

/** The answers an expression can give: a literal, or a choice between literals. */
function answers(node: ts.Node | undefined): string[] | undefined {
  if (!node) return undefined;
  if (ts.isConditionalExpression(node)) {
    const [a, b] = [answers(node.whenTrue), answers(node.whenFalse)];
    return a && b ? [...new Set([...a, ...b])] : undefined;
  }
  if (ts.isParenthesizedExpression(node)) return answers(node.expression);
  const value = literal(node);
  return value === undefined ? undefined : [value];
}

function scan(file: string): Power[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const where = (node: ts.Node) => `${relative(root, file)} › ${owner(node, source)}`;
  const found: Power[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = text(node.expression, source);
      const args = node.arguments.map(literal);
      const add = (does: Power['does'], extra: Partial<Power> = {}) =>
        found.push({ where: where(node), does, call: text(node, source).slice(0, 80), ...guard(node, source), ...extra });
      // ReposService: merge brings a branch in (and pushes it when the repository has a remote); publish readies one to push.
      if (/(^|\.)repos\.(merge|publish)$/.test(callee)) add(callee.endsWith('merge') ? 'merge' : 'push');
      // A git command run by the server itself.
      else if (/^(git|sh|run)$/.test(callee) && args.includes('push')) add('push');
      // InboxService.resolve: answering a decision, which runs its action when the answer approves it.
      else if (/(^|\.)inbox\.resolve$/.test(callee)) add('resolve', { answers: answers(node.arguments[1]) });
      // The server calling its own routes: whatever it reaches, it reaches without a person.
      else if (/(^|\.)app\.request$/.test(callee)) add('request', { method: args[0] });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Every power in the server code: integrations and the kernel, but not pages, which run in the person's browser. */
export function powers(): Power[] {
  return [join(root, 'integrations'), join(root, 'packages', 'server')]
    .flatMap(files)
    .filter(f => /\.(ts|mjs)$/.test(f) && !f.endsWith('.d.ts'))
    .flatMap(scan);
}
