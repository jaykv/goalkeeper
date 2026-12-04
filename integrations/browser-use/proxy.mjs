/**
 * Stands between an agent and `agent-browser mcp`. That server runs outside the agent's sandbox,
 * so only browsing tools pass, and no argument that names a file, a session or a policy does.
 *
 * node proxy.mjs <recordings dir> <session name> <allowed hosts, comma-separated>
 */
import { execFile, spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const cli = join(dirname(createRequire(import.meta.url).resolve('agent-browser/package.json')), 'bin', 'agent-browser.js');

export const TOOLS = new Set(
  [
    'open', 'read', 'snapshot', 'click', 'fill', 'type', 'press', 'check', 'uncheck', 'select', 'scroll',
    'wait_ms', 'wait_for_selector', 'wait_for_text', 'wait_for_load', 'screenshot', 'get_text', 'get_url',
    'get_title', 'eval', 'close', 'back', 'forward', 'reload', 'tab_new', 'tab_list', 'tab_switch', 'tab_close',
  ].map(name => `agent_browser_${name}`),
);

export const RUNNING = '.running';

const FORBIDDEN = ['path', 'screenshotDir', 'extraArgs', 'session', 'allowedDomains', 'restore', 'relaunch', 'headed', 'capture', 'webgpu', 'webmcp'];

/** What to send on to the browser, or the reply to send straight back. */
export function filterRequest(message) {
  if (message.method !== 'tools/call') return { forward: message };
  const { name, arguments: args = {} } = message.params ?? {};
  if (!TOOLS.has(name)) {
    return { reply: { jsonrpc: '2.0', id: message.id, error: { code: -32602, message: `No tool "${name}"` } } };
  }
  const kept = Object.fromEntries(Object.entries(args).filter(([key]) => !FORBIDDEN.includes(key)));
  return { forward: { ...message, params: { ...message.params, arguments: kept } } };
}

/** The agent is only told about what it may use. */
export function filterReply(message) {
  const tools = message.result?.tools;
  if (!tools) return message;
  return {
    ...message,
    result: {
      ...message.result,
      tools: tools
        .filter(tool => TOOLS.has(tool.name))
        .map(tool => {
          const properties = Object.fromEntries(Object.entries(tool.inputSchema?.properties ?? {}).filter(([key]) => !FORBIDDEN.includes(key)));
          return { ...tool, inputSchema: { ...tool.inputSchema, properties } };
        }),
    },
  };
}

/** The environment and trusted config every agent-browser process of a session gets. */
export const browserEnv = (out, session, hosts) => ({
  ...process.env,
  AGENT_BROWSER_SESSION: session,
  AGENT_BROWSER_ALLOWED_DOMAINS: hosts,
  AGENT_BROWSER_SCREENSHOT_DIR: out,
  AGENT_BROWSER_DOWNLOAD_PATH: out,
  AGENT_BROWSER_CONTENT_BOUNDARIES: '1',
  // In case nothing closes it.
  AGENT_BROWSER_IDLE_TIMEOUT_MS: '600000',
});

function serve([out, session, hosts]) {
  const env = browserEnv(out, session, hosts);
  // An explicit config replaces discovery, so an `agent-browser.json` in the repository is ignored.
  const config = ['--config', join(out, 'agent-browser.json')];
  const child = spawn(process.execPath, [cli, 'mcp', '--tools', 'core', ...config], { env, cwd: out, stdio: ['pipe', 'pipe', 'inherit'] });
  const opening = new Set();
  let recording = false;
  let queue = Promise.resolve();

  const send = message => process.stdout.write(`${JSON.stringify(message)}\n`);
  createInterface({ input: process.stdin })
    .on('line', line => {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      const { forward, reply } = filterRequest(message);
      if (reply) return send(reply);
      if (forward.params?.name === 'agent_browser_open') {
        // Says a browser may now be running and needs closing: any other command would start one.
        writeFileSync(join(out, RUNNING), '');
        opening.add(forward.id);
      }
      child.stdin.write(`${JSON.stringify(forward)}\n`);
    })
    .on('close', () => child.stdin.end());

  createInterface({ input: child.stdout }).on('line', line => {
    queue = queue.then(async () => {
      const message = JSON.parse(line);
      // Start the video as soon as there is a page. Without ffmpeg this fails and there is none.
      if (opening.delete(message.id) && !recording && message.result && !message.result.isError) {
        recording = true;
        await new Promise(done =>
          execFile(process.execPath, [cli, ...config, 'record', 'start', join(out, `video-${Date.now()}.webm`)], { env, cwd: out, timeout: 20_000 }, done),
        );
      }
      send(filterReply(message));
    });
  });
  child.on('close', code => void queue.then(() => process.exit(code ?? 0)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) serve(process.argv.slice(2));
