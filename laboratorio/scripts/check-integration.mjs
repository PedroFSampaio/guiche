import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../', import.meta.url));
for (const basePath of ['', '/lab']) {
  console.log(`\n=== Testes com a agenda em ${basePath || '/'} ===\n`);
  const exitCode = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--test', '--test-concurrency=1', 'tests/admin-recovery.test.mjs', 'tests/bootstrap.test.mjs', 'tests/deployment.test.mjs', 'tests/mount-path.test.mjs', 'tests/workflows.test.mjs'], { cwd, stdio: 'inherit', env: { ...process.env, TEST_BASE_PATH: basePath } });
    child.once('error', reject);
    child.once('exit', code => resolve(code ?? 1));
  });
  if (exitCode) { process.exitCode = exitCode; break; }
}
