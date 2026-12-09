/**
 * Finds exports nothing imports, for test/unused-exports.test.ts. Reads every source file's imports
 * and re-exports, follows `export *` and `export { x } from`, and treats a dynamic `import()` or a
 * namespace import as using all of a file. A default export is what goalkeeper loads an integration's
 * server.ts and web.tsx by, so defaults count as used.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { files } from './boundaries.ts';
import { root } from './helpers.ts';

const SDK: Record<string, string> = JSON.parse(readFileSync(join(root, 'packages/sdk/package.json'), 'utf8')).exports;

function resolveSpec(from: string, spec: string): string | undefined {
  if (spec.startsWith('@goalkeeper/sdk')) {
    const sub = SDK[`.${spec.slice('@goalkeeper/sdk'.length)}`];
    return sub ? join(root, 'packages/sdk', sub) : undefined;
  }
  if (!spec.startsWith('.')) return undefined;
  const path = resolve(dirname(from), spec);
  return existsSync(path) ? path : undefined;
}

interface Module {
  /** Names it declares and exports itself. */
  own: Set<string>;
  /** Names it passes on from another file: exported name -> [file, name there]. */
  passes: Map<string, [string, string]>;
  /** Files whose every export it passes on. */
  stars: string[];
}

export function unused(): string[] {
  const dirs = ['integrations', 'packages', 'test', 'scripts', 'flows'].map(d => join(root, d)).filter(existsSync);
  const all = [...dirs.flatMap(files), join(root, 'vet.config.ts')].filter(f => /\.(ts|tsx|mjs)$/.test(f) && !f.endsWith('.d.ts'));
  const modules = new Map<string, Module>();
  const uses: [string, string][] = [];
  const whole = new Set<string>();

  for (const file of all) {
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    const mod: Module = { own: new Set(), passes: new Map(), stars: [] };
    modules.set(file, mod);
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        const spec = node.arguments[0];
        const target = spec && ts.isStringLiteral(spec) ? resolveSpec(file, spec.text) : undefined;
        if (target) whole.add(target);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    for (const node of source.statements) {
      if (ts.isImportDeclaration(node)) {
        const target = resolveSpec(file, (node.moduleSpecifier as ts.StringLiteral).text);
        const clause = node.importClause;
        if (!target || !clause) continue;
        if (clause.name) uses.push([target, 'default']);
        if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) whole.add(target);
        else if (clause.namedBindings) for (const e of clause.namedBindings.elements) uses.push([target, (e.propertyName ?? e.name).text]);
        continue;
      }
      if (ts.isExportDeclaration(node)) {
        const target = node.moduleSpecifier && resolveSpec(file, (node.moduleSpecifier as ts.StringLiteral).text);
        if (!node.exportClause) {
          if (target) mod.stars.push(target);
        } else if (ts.isNamedExports(node.exportClause)) {
          for (const e of node.exportClause.elements) {
            const name = (e.propertyName ?? e.name).text;
            if (target) mod.passes.set(e.name.text, [target, name]);
            else mod.own.add(e.name.text);
          }
        }
        continue;
      }
      if (ts.isExportAssignment(node)) continue;
      const mods = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
      if (!mods?.some(m => m.kind === ts.SyntaxKind.ExportKeyword) || mods.some(m => m.kind === ts.SyntaxKind.DefaultKeyword)) continue;
      if (ts.isVariableStatement(node)) for (const d of node.declarationList.declarations) mod.own.add(d.name.getText(source));
      else {
        const name = (node as ts.DeclarationStatement).name?.getText(source);
        if (name) mod.own.add(name);
      }
    }
  }

  // Spread each use to where the name really lives.
  const used = new Set<string>();
  const mark = (file: string, name: string, seen = new Set<string>()) => {
    const key = `${file}\0${name}`;
    if (seen.has(key)) return;
    seen.add(key);
    used.add(key);
    const mod = modules.get(file);
    if (!mod) return;
    const passed = mod.passes.get(name);
    if (passed) mark(passed[0], passed[1], seen);
    if (!mod.own.has(name)) for (const star of mod.stars) mark(star, name, seen);
  };
  for (const [file, name] of uses) mark(file, name);
  for (const file of whole) {
    const mod = modules.get(file);
    for (const name of [...(mod?.own ?? []), ...(mod?.passes.keys() ?? [])]) mark(file, name);
  }

  const found: string[] = [];
  for (const [file, mod] of modules) {
    // Tests are where things get used, not offered.
    if (/\.test\.ts$/.test(file)) continue;
    for (const name of [...mod.own, ...mod.passes.keys()]) if (!used.has(`${file}\0${name}`)) found.push(`${relative(root, file)} › ${name}`);
  }
  return found.sort();
}
