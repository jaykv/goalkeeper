/** A loader for the Agent Plugins 1.0.0 format (https://agent-plugins.org/specification). */
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { parse as yaml } from 'yaml';

const SCHEMA = (file: string) => `https://agent-plugins.org/schemas/1.0.0/${file}.schema.json`;
const FIELDS = ['$schema', 'name', 'version', 'description', 'author', 'homepage', 'repository', 'license', 'keywords', 'extensions'];

export interface Skill {
  name: string;
  description: string;
  path: string;
}

export type Server =
  | { name: string; type: 'stdio'; command: string; args: string[]; env: Record<string, string>; cwd: string }
  | { name: string; type: 'streamable-http'; url: string; headers: Record<string, string> };

export interface Plugin {
  name: string;
  version?: string;
  description?: string;
  root: string;
  skills: Skill[];
  servers: Server[];
  /** What was skipped or ignored, and why. */
  problems: string[];
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isStrings = (v: unknown): v is Record<string, string> => isObject(v) && Object.values(v).every(x => typeof x === 'string');
const within = (path: string, root: string) => path === root || path.startsWith(root + sep);

/** The real path, only if it stays inside; undefined if it is missing. Throws if it escapes. */
function contained(root: string, ...parts: string[]): string | undefined {
  const path = resolve(root, ...parts);
  if (!within(path, root)) throw new Error(`${parts.join('/')} leaves the plugin`);
  if (!existsSync(path)) return undefined;
  const real = realpathSync(path);
  if (!within(real, root)) throw new Error(`${parts.join('/')} points outside the plugin`);
  return real;
}

function manifest(root: string, problems: string[]) {
  const path = contained(root, 'plugin.json');
  if (!path) throw new Error('There is no plugin.json');
  const m = JSON.parse(readFileSync(path, 'utf8'));
  if (!isObject(m)) throw new Error('plugin.json is not an object');
  if (m.$schema !== SCHEMA('plugin')) throw new Error(`Unsupported or missing $schema: ${String(m.$schema)}`);
  const name = m.name;
  if (typeof name !== 'string' || name.length > 64 || !/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(name) || /--|\.\./.test(name)) {
    throw new Error(`"${String(name)}" is not a valid plugin name`);
  }
  for (const field of ['version', 'description', 'homepage', 'repository', 'license']) {
    if (m[field] !== undefined && typeof m[field] !== 'string') throw new Error(`${field} must be a string`);
  }
  if (m.keywords !== undefined && !(Array.isArray(m.keywords) && m.keywords.every(k => typeof k === 'string'))) throw new Error('keywords must be strings');
  if (m.author !== undefined && !(isStrings(m.author) && Object.keys(m.author).every(k => ['name', 'email', 'url'].includes(k)))) {
    throw new Error('author may hold name, email and url strings');
  }
  for (const field of Object.keys(m).filter(f => !FIELDS.includes(f))) problems.push(`Ignored unknown field "${field}"`);
  if (m.extensions !== undefined && !isObject(m.extensions)) problems.push('Ignored "extensions": it is not an object');
  return { name, version: m.version as string | undefined, description: m.description as string | undefined };
}

/** The skills in `<root>/skills/<name>/SKILL.md`, each checked against the Agent Skills rules; what fails is said in `problems`. */
export function readSkills(root: string, problems: string[]): Skill[] {
  return skills(root, problems);
}

function skills(root: string, problems: string[]): Skill[] {
  let dir: string | undefined;
  try {
    dir = contained(root, 'skills');
    if (!dir) return [];
    if (!statSync(dir).isDirectory()) throw new Error('skills is not a directory');
  } catch (error) {
    problems.push(`Skills: ${(error as Error).message}`);
    return [];
  }
  return readdirSync(dir)
    .sort()
    .flatMap(name => {
      try {
        const path = contained(root, 'skills', name, 'SKILL.md');
        if (!path || !statSync(path).isFile()) return [];
        const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(path, 'utf8'))?.[1];
        if (!front) throw new Error('has no frontmatter');
        const { name: declared, description } = yaml(front) ?? {};
        if (declared !== name) throw new Error('its name does not match its folder');
        if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) || name.length > 64) throw new Error('its name is not valid');
        if (typeof description !== 'string' || !description.trim() || description.length > 1024) throw new Error('needs a description of up to 1024 characters');
        return [{ name, description: description.trim().replace(/\s+/g, ' '), path }];
      } catch (error) {
        problems.push(`Skill "${name}": ${(error as Error).message}`);
        return [];
      }
    });
}

function server(root: string, data: string, name: string, entry: unknown): Server {
  if (!isObject(entry)) throw new Error('is not an object');
  const only = (...fields: string[]) => {
    const unknown = Object.keys(entry).find(k => !fields.includes(k));
    if (unknown) throw new Error(`unknown field "${unknown}"`);
  };
  const expand = (text: string) => text.replace(/\$\{(PLUGIN_ROOT|PLUGIN_DATA)\}/g, (_, key) => (key === 'PLUGIN_ROOT' ? root : data));

  if (entry.type === 'streamable-http') {
    only('type', 'url', 'headers');
    const url = new URL(String(entry.url));
    const loopback = url.hostname === 'localhost' || url.hostname === '[::1]' || /^127(\.\d+){3}$/.test(url.hostname);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) throw new Error('remote servers must use https');
    if (url.username || url.password || url.hash) throw new Error('the url may not carry a user or a fragment');
    const headers = entry.headers ?? {};
    if (!isStrings(headers)) throw new Error('headers must be strings');
    const names = Object.keys(headers).map(h => h.toLowerCase());
    if (new Set(names).size !== names.length) throw new Error('a header is given twice');
    if (Object.entries(headers).some(([k, v]) => !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(k) || /[\r\n\0]/.test(v))) throw new Error('not a valid header');
    return { name, type: 'streamable-http', url: url.href, headers };
  }
  if (entry.type === 'sse') throw new Error('the deprecated sse transport is not supported');
  if (entry.type !== 'stdio') throw new Error(`unknown type "${String(entry.type)}"`);
  only('type', 'command', 'args', 'env', 'cwd');
  if (typeof entry.command !== 'string' || !entry.command) throw new Error('needs a command');
  let command: string = entry.command;
  if (command.startsWith('./')) {
    const path = contained(root, command);
    if (!path) throw new Error(`${command} does not exist`);
    command = path;
  } else if (/[\\/\s]/.test(command)) throw new Error('command is one program name, or a path starting "./"');
  const args = entry.args ?? [];
  if (!Array.isArray(args) || !args.every(a => typeof a === 'string')) throw new Error('args must be strings');
  const env = entry.env ?? {};
  if (!isStrings(env)) throw new Error('env must be strings');
  if ('PLUGIN_ROOT' in env || 'PLUGIN_DATA' in env) throw new Error('PLUGIN_ROOT and PLUGIN_DATA are set by goalkeeper');
  let cwd = root;
  if (entry.cwd !== undefined) {
    const given = String(entry.cwd);
    const base = /^\$\{PLUGIN_DATA\}(\/|$)/.test(given) ? data : /^(\.\/|\$\{PLUGIN_ROOT\}(\/|$))/.test(given) ? root : undefined;
    if (!base) throw new Error('cwd must start with "./", ${PLUGIN_ROOT} or ${PLUGIN_DATA}');
    cwd = resolve(root, expand(given));
    if (!within(cwd, base) || (existsSync(cwd) && !within(realpathSync(cwd), base))) throw new Error('cwd leaves its folder');
  }
  return {
    name,
    type: 'stdio',
    command,
    args: args.map(expand),
    env: { ...Object.fromEntries(Object.entries(env).map(([k, v]) => [k, expand(v)])), PLUGIN_ROOT: root, PLUGIN_DATA: data },
    cwd,
  };
}

function servers(root: string, data: string, problems: string[]): Server[] {
  try {
    const path = contained(root, 'mcp.json');
    if (!path) return [];
    if (!statSync(path).isFile()) throw new Error('mcp.json is not a file');
    const config = JSON.parse(readFileSync(path, 'utf8'));
    if (!isObject(config) || config.$schema !== SCHEMA('mcp') || !isObject(config.mcpServers) || Object.keys(config).length !== 2) {
      throw new Error('mcp.json needs exactly $schema (1.0.0) and mcpServers');
    }
    return Object.entries(config.mcpServers).flatMap(([name, entry]) => {
      try {
        return [server(root, data, name, entry)];
      } catch (error) {
        problems.push(`MCP server "${name}": ${(error as Error).message}`);
        return [];
      }
    });
  } catch (error) {
    problems.push(`MCP: ${(error as Error).message}`);
    return [];
  }
}

/** `data` is the plugin's own writable folder, kept across updates. */
export function loadPlugin(directory: string, data: (name: string) => string): Plugin {
  const root = realpathSync(directory);
  const problems: string[] = [];
  const described = manifest(root, problems);
  return { ...described, root, skills: skills(root, problems), servers: servers(root, data(described.name), problems), problems };
}

