import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';

const isLoopback = (host: string) => ['127.0.0.1', 'localhost', '::1'].includes(host);

export function readConfig(env: NodeJS.ProcessEnv) {
  const host = env.GOALKEEPER_HOST || '127.0.0.1';
  const port = Number(env.PORT || env.GOALKEEPER_PORT || 4300);
  const publicUrl = env.GOALKEEPER_PUBLIC_URL ? new URL(env.GOALKEEPER_PUBLIC_URL) : undefined;
  const given = env.GOALKEEPER_TOKEN;
  // Reachable from elsewhere: a throwaway token or plain http would hand the machine to whoever asks.
  if (!isLoopback(host)) {
    if (!given || given.length < 24) throw new Error('Set GOALKEEPER_TOKEN (24+ characters, e.g. `openssl rand -hex 32`) to listen beyond this machine');
    if (!publicUrl) throw new Error('Set GOALKEEPER_PUBLIC_URL to the address people will open');
  }
  if (publicUrl && publicUrl.protocol !== 'https:' && !isLoopback(publicUrl.hostname)) {
    throw new Error('GOALKEEPER_PUBLIC_URL must be https: put a TLS proxy in front');
  }
  return {
    host,
    port,
    publicUrl,
    token: given || randomBytes(24).toString('hex'),
    tokenGiven: !!given,
    dataDir: env.GOALKEEPER_DATA || join(homedir(), '.goalkeeper'),
  };
}
