import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hiddenFrom, isolation, privateSandbox } from '../integrations/repos/sandbox.ts';
import { fileStore } from '../integrations/store/server.ts';
import { createVault } from '../packages/server/src/vault.ts';

const dir = () => mkdtempSync(join(tmpdir(), 'gk-vault-'));

describe('encryption at rest', () => {
  it('seals credential records, including ones written before it existed', () => {
    const data = dir();
    const records = join(data, 'data');
    mkdirSync(records);
    writeFileSync(join(records, 'secrets.json'), '[{"id":"A","value":"old-plain-value"}]');
    const store = fileStore(records, undefined, createVault(data));
    const secrets = store.collection<{ id: string; value: string }>('secrets', { sealed: true });
    expect(secrets.get('A')!.value).toBe('old-plain-value');
    expect(readFileSync(join(records, 'secrets.json'), 'utf8')).not.toContain('old-plain-value');
    secrets.put({ id: 'B', value: 'new-value' });
    expect(readFileSync(join(records, 'secrets.json'), 'utf8')).toMatch(/^sealed:v1:/);
    const again = fileStore(records, undefined, createVault(data)).collection<{ id: string; value: string }>('secrets', { sealed: true });
    expect(again.get('B')!.value).toBe('new-value');
  });

  it('refuses a wrong key or an altered file rather than starting empty', () => {
    const data = dir();
    const vault = createVault(data, 'a-passphrase-of-enough-length');
    const sealed = vault.seal('hello');
    expect(vault.open(sealed)).toBe('hello');
    expect(() => createVault(data, 'another-passphrase-of-enough-length').open(sealed)).toThrow('Could not decrypt');
    expect(() => vault.open(sealed.slice(0, -4) + 'AAAA')).toThrow('Could not decrypt');
    expect(() => createVault(data, 'short')).toThrow('24 characters');
  });
});

describe.runIf(isolation() === 'seatbelt')('the sandbox for agent commands', () => {
  it('cannot read the server\'s own folders, and still works in its copy', async () => {
    // Under home: temporary folders are treated specially by sandbox profiles.
    const root = realpathSync(mkdtempSync(join(homedir(), '.gk-sandbox-test-')));
    try {
      for (const name of ['work', 'data', 'sandbox']) mkdirSync(join(root, name));
      writeFileSync(join(root, 'data', 'key'), 'CANARY');
      const sandbox = await privateSandbox(
        { workingDirectory: join(root, 'work'), env: { PATH: process.env.PATH ?? '' } },
        hiddenFrom([join(root, 'data'), join(root, 'sandbox')]),
      );
      await sandbox._start();
      const stolen = await sandbox.executeCommand!('cat', [join(root, 'data', 'key')]);
      expect(stolen.stdout).not.toContain('CANARY');
      expect(stolen.success).toBe(false);
      expect((await sandbox.executeCommand!('sh', ['-c', 'echo ok > made && cat made'])).stdout).toContain('ok');
      // The usual limits still hold: nothing outside the copy can be written.
      expect((await sandbox.executeCommand!('sh', ['-c', `echo x > ${join(root, 'escaped')}`])).success).toBe(false);
      await sandbox._destroy();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 30_000);
});
