import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError } from './errors.mjs';

export function createCredentialStore(launcher, localAppData) {
  const directory = join(localAppData, 'SIWC Translate');
  const path = join(directory, 'credentials.dpapi');

  function helper(mode) {
    return spawn(launcher, [mode], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  }

  async function protect(mode, data) {
    const process = helper(mode);
    const exited = once(process, 'close');
    exited.catch(() => {});
    const chunks = [];
    process.stdout.on('data', chunk => chunks.push(chunk));
    process.stdin.on('error', () => {});
    process.stdin.end(data);
    const [code] = await exited;
    if (code !== 0) throw new AppError('credential_error');
    return Buffer.concat(chunks);
  }

  async function read() {
    let cipher;
    try {
      cipher = await readFile(path);
    } catch (error) {
      if (error.code === 'ENOENT') {
        return { hostId: 'urn:uuid:' + randomUUID(), activeAccountId: null, accounts: [] };
      }
      throw error;
    }
    const data = JSON.parse((await protect('--unprotect', cipher)).toString('utf8'));
    if (typeof data?.hostId !== 'string' || !Array.isArray(data.accounts)) {
      throw new AppError('credential_error');
    }
    return data;
  }

  async function save(state) {
    const bytes = await protect('--protect', Buffer.from(JSON.stringify(state)));
    await mkdir(directory, { recursive: true });
    const temp = join(directory, 'credentials-' + randomUUID() + '.tmp');
    try {
      await writeFile(temp, bytes, { flag: 'wx' });
      await rename(temp, path);
    } finally {
      await unlink(temp).catch(() => {});
    }
  }

  return {
    async withState(use) {
      const lock = helper('--lock');
      const closed = once(lock, 'close');
      closed.catch(() => {});
      lock.stdin.on('error', () => {});
      try {
        const acquired = once(lock.stdout, 'data');
        acquired.catch(() => {});
        const signaled = await Promise.race([acquired.then(([buffer]) => buffer[0] === 1), closed.then(() => false)]);
        if (!signaled) throw new AppError('credential_error');
        const state = await read();
        return await use(state, () => save(state));
      } catch (error) {
        if (error instanceof AppError) throw error;
        throw new AppError('credential_error');
      } finally {
        lock.stdin.end();
        await closed.catch(() => {});
      }
    },
  };
}
