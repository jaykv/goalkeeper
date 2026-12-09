/**
 * What the kernel and shell offer, for test/kernel-surface.test.ts: every name each file of
 * `packages/` exports, and the members of each exported interface, type or class.
 */
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { files } from './boundaries.ts';
import { root } from './helpers.ts';

const exported = (node: ts.Node) => ts.canHaveModifiers(node) && !!ts.getModifiers(node)?.some(m => m.kind === ts.SyntaxKind.ExportKeyword);

function members(node: ts.Node, source: ts.SourceFile): string[] {
  const list =
    ts.isInterfaceDeclaration(node) || ts.isClassDeclaration(node)
      ? node.members
      : ts.isTypeAliasDeclaration(node) && ts.isTypeLiteralNode(node.type)
        ? node.type.members
        : undefined;
  if (!list) return [];
  return list
    .filter(m => m.name && !(ts.canHaveModifiers(m) && ts.getModifiers(m)?.some(x => x.kind === ts.SyntaxKind.PrivateKeyword)))
    .map(m => m.name!.getText(source))
    .filter(name => !name.startsWith('#'));
}

/** "packages/sdk/src/server.ts": ["HttpError", "ServerContext", "ServerContext.route", ...] */
export function surface(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const file of files(join(root, 'packages')).filter(f => /\/src\//.test(f) && /\.(ts|tsx)$/.test(f)).sort()) {
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    const names = new Set<string>();
    for (const node of source.statements) {
      if (ts.isExportDeclaration(node)) {
        const from = node.moduleSpecifier && (node.moduleSpecifier as ts.StringLiteral).text;
        if (!node.exportClause) names.add(`* from ${from}`);
        else if (ts.isNamedExports(node.exportClause)) for (const e of node.exportClause.elements) names.add(e.name.text);
        continue;
      }
      if (ts.isExportAssignment(node)) {
        names.add('default');
        continue;
      }
      if (!exported(node)) continue;
      const isDefault = ts.getModifiers(node as ts.HasModifiers)?.some(m => m.kind === ts.SyntaxKind.DefaultKeyword);
      if (ts.isVariableStatement(node)) for (const d of node.declarationList.declarations) names.add(d.name.getText(source));
      else {
        const name = isDefault ? 'default' : (node as ts.DeclarationStatement).name?.getText(source);
        if (!name) continue;
        names.add(name);
        for (const m of members(node, source)) names.add(`${name}.${m}`);
      }
    }
    if (names.size) out[relative(root, file)] = [...names].sort();
  }
  return out;
}

export const fixture = join(root, 'test', 'fixtures', 'kernel-surface.json');

// `pnpm tsx test/surface.ts --write` records the surface as it is now, for a change made on purpose.
if (process.argv[1] && import.meta.filename === process.argv[1] && process.argv.includes('--write')) {
  const { writeFileSync } = await import('node:fs');
  writeFileSync(fixture, `${JSON.stringify(surface(), null, 2)}\n`);
}
