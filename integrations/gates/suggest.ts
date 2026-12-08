import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Layer, Suggestion } from './api.ts';

/** Script names that are checks a command can decide, and which layer each belongs to. */
const SCRIPTS: [RegExp, string, Layer][] = [
  [/^(typecheck|type-check|types|tsc|check-types)$/, 'Types', 'static'],
  [/^(lint|eslint|biome|oxlint)$/, 'Lint', 'static'],
  [/^(format:check|fmt:check|prettier:check|check-format)$/, 'Formatting', 'static'],
  [/^(knip|deadcode|unused|depcheck)$/, 'Dead code', 'static'],
  [/^(depcruise|deps|boundaries|lint:deps|arch)$/, 'Import boundaries', 'static'],
  [/^(test|test:unit|test:integration)$/, 'Tests', 'tests'],
  [/^(e2e|test:e2e|smoke|test:smoke)$/, 'End-to-end tests', 'runtime'],
  [/^(fuzz|test:fuzz|test:property)$/, 'Fuzzing', 'runtime'],
  [/^(evals?|test:evals?)$/, 'Evals', 'evals'],
];

function packageManager(dir: string) {
  if (existsSync(join(dir, 'pnpm-lock.yaml'))) return 'pnpm';
  if (existsSync(join(dir, 'bun.lock')) || existsSync(join(dir, 'bun.lockb'))) return 'bun run';
  if (existsSync(join(dir, 'yarn.lock'))) return 'yarn';
  return 'npm run';
}

const read = (dir: string, file: string) => {
  try {
    return readFileSync(join(dir, file), 'utf8');
  } catch {
    return undefined;
  }
};

/**
 * Gates the repository already has the makings of, read from its own files. Nothing is added
 * until a person picks it: they know which of these are trustworthy and fast enough to gate on.
 */
export function suggest(dir: string): Suggestion[] {
  const found: Suggestion[] = [];
  const pkg = read(dir, 'package.json');
  if (pkg) {
    const scripts: Record<string, string> = (() => {
      try {
        return JSON.parse(pkg).scripts ?? {};
      } catch {
        return {};
      }
    })();
    const pm = packageManager(dir);
    for (const name of Object.keys(scripts)) {
      const match = SCRIPTS.find(([pattern]) => pattern.test(name));
      if (match) found.push({ name: match[1], layer: match[2], command: `${pm} ${name}`, from: `package.json scripts.${name}` });
    }
    const playwright = ['ts', 'js', 'mjs', 'cjs'].some(ext => existsSync(join(dir, `playwright.config.${ext}`)));
    if (playwright && !found.some(s => s.layer === 'runtime')) {
      found.push({ name: 'End-to-end tests', layer: 'runtime', command: 'npx playwright test', from: 'playwright.config' });
    }
    if (!found.some(s => s.name === 'Types') && existsSync(join(dir, 'tsconfig.json'))) {
      found.push({ name: 'Types', layer: 'static', command: 'npx tsc --noEmit', from: 'tsconfig.json' });
    }
  }
  if (read(dir, 'Cargo.toml') !== undefined) {
    found.push(
      { name: 'Types', layer: 'static', command: 'cargo check --all-targets', from: 'Cargo.toml' },
      { name: 'Lint', layer: 'static', command: 'cargo clippy --all-targets -- -D warnings', from: 'Cargo.toml' },
      { name: 'Tests', layer: 'tests', command: 'cargo test', from: 'Cargo.toml' },
    );
  }
  if (read(dir, 'go.mod') !== undefined) {
    found.push(
      { name: 'Vet', layer: 'static', command: 'go vet ./...', from: 'go.mod' },
      { name: 'Tests', layer: 'tests', command: 'go test ./...', from: 'go.mod' },
    );
  }
  const py = read(dir, 'pyproject.toml');
  if (py !== undefined) {
    if (/\[tool\.ruff/.test(py)) found.push({ name: 'Lint', layer: 'static', command: 'ruff check .', from: 'pyproject.toml [tool.ruff]' });
    if (/\[tool\.mypy/.test(py)) found.push({ name: 'Types', layer: 'static', command: 'mypy .', from: 'pyproject.toml [tool.mypy]' });
    if (/\[tool\.pyright/.test(py)) found.push({ name: 'Types', layer: 'static', command: 'pyright', from: 'pyproject.toml [tool.pyright]' });
    if (/pytest/.test(py)) found.push({ name: 'Tests', layer: 'tests', command: 'pytest -q', from: 'pyproject.toml' });
  }
  const make = read(dir, 'Makefile');
  if (make) {
    for (const target of ['lint', 'typecheck', 'test', 'check']) {
      if (new RegExp(`^${target}:`, 'm').test(make) && !found.some(s => s.command.endsWith(` ${target}`))) {
        found.push({ name: target === 'test' ? 'Tests' : target === 'lint' ? 'Lint' : target === 'typecheck' ? 'Types' : 'Checks', layer: target === 'test' ? 'tests' : 'static', command: `make ${target}`, from: `Makefile ${target}` });
      }
    }
  }
  return found;
}
