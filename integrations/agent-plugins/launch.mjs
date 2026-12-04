// Starts a plugin's server in its working folder, which not every MCP client can set itself.
// node launch.mjs <cwd> <command> [args...]
import { spawn } from 'node:child_process';

const [cwd, command, ...args] = process.argv.slice(2);
const child = spawn(command, args, { cwd, stdio: 'inherit' });
child.on('error', error => {
  console.error(error.message);
  process.exit(127);
});
child.on('exit', code => process.exit(code ?? 1));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
