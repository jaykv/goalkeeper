import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const MAX_BYTES = 1_000_000;

/**
 * The command that most likely runs a repository's tests, read from the files at its root, so a
 * preset's Bots and checks don't start out failing on a guess like `npm test` in a Go project.
 * Undefined when nothing says.
 */
export function guessTestCommand(dir: string): { command: string; from: string } | undefined {
  // A clone is anyone's to fill: a "package.json" that is a pipe or a link to /dev/zero must not
  // hang or fill the server, so only ordinary files of a sensible size count.
  const file = (name: string) => {
    try {
      const stat = statSync(join(dir, name));
      return stat.isFile() ? stat : undefined;
    } catch {
      return undefined;
    }
  };
  const has = (name: string) => !!file(name);
  const read = (name: string) => {
    const stat = file(name);
    if (!stat || stat.size > MAX_BYTES) return "";
    try {
      return readFileSync(join(dir, name), "utf8").slice(0, MAX_BYTES);
    } catch {
      return "";
    }
  };
  if (has("package.json")) {
    let scripts: Record<string, string> = {};
    try {
      scripts = JSON.parse(read("package.json")).scripts ?? {};
    } catch {}
    const tool = has("pnpm-lock.yaml") ? "pnpm" : has("yarn.lock") ? "yarn" : has("bun.lock") || has("bun.lockb") ? "bun" : "npm";
    // npm's own placeholder script fails on purpose.
    if (scripts.test && !/no test specified/.test(scripts.test)) return { command: tool === "bun" ? "bun run test" : `${tool} test`, from: "package.json" };
  }
  if (has("Cargo.toml")) return { command: "cargo test", from: "Cargo.toml" };
  if (has("go.mod")) return { command: "go test ./...", from: "go.mod" };
  if (has("pyproject.toml") || has("pytest.ini") || has("setup.py")) return { command: "pytest", from: has("pyproject.toml") ? "pyproject.toml" : has("pytest.ini") ? "pytest.ini" : "setup.py" };
  if (has("Gemfile")) return { command: "bundle exec rake test", from: "Gemfile" };
  if (has("mix.exs")) return { command: "mix test", from: "mix.exs" };
  if (has("pom.xml")) return { command: "mvn -q test", from: "pom.xml" };
  if (has("build.gradle") || has("build.gradle.kts")) return { command: "./gradlew test", from: "Gradle" };
  if (/^test:/m.test(read("Makefile"))) return { command: "make test", from: "Makefile" };
  return undefined;
}
