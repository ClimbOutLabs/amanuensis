import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** Creates a disposable owner with the terminal command used by a local installation. */
export async function createLocalAccount({
  env,
  email,
  password,
}: {
  env: NodeJS.ProcessEnv;
  email: string;
  password: string;
}) {
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli/main.ts', 'create-account'], {
    cwd: fileURLToPath(new URL('../../../trueforge/', import.meta.url)),
    env,
    stdio: ['pipe', 'ignore', 'inherit'],
  });
  const exit = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', resolve);
  });
  child.stdin.end(`${email}\n${password}\n${password}\n`);
  assert.equal(await exit, 0, 'create-account did not make the sign-in');
}
