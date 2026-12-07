import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createServiceGateway } from './service-gateway.mjs';
import { PUBLIC_LAB_URL } from '../laboratorio/deployment.config.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const port = Number(process.env.PORT || 3000);
const guichePort = Number(process.env.GUICHE_INTERNAL_PORT || 3001);
const labPort = Number(process.env.LAB_INTERNAL_PORT || 3002);
for (const value of [port, guichePort, labPort]) if (!Number.isInteger(value) || value < 1 || value > 65535) throw Error('Portas inválidas.');
if (new Set([port, guichePort, labPort]).size !== 3) throw Error('As três portas devem ser diferentes.');
// Next loads route modules lazily. Start maintenance here, before any HTTP access.
process.env.GUICHE_DATA_DIR = path.resolve(root, process.env.GUICHE_DATA_DIR || '.local-data');
process.env.GUICHE_BUILD = '0';
process.env.GUICHE_RETENTION_MANAGED = '0';
let retentionManaged = false;
try { await import('../lib/local-env.ts'); retentionManaged = true; }
catch (error) { console.error('Falha ao iniciar a retenção do guichê:', error.message); }
const labDataDir = path.resolve(process.env.LAB_DATA_DIR || path.join(root, '.lab-data'));
const labDb = path.join(labDataDir, 'agenda.sqlite');
const gateway = createServiceGateway({ guichePort, labPort });
const children = new Set(), retries = new Set();
let stopping = false;

function schedule(name, definition) {
  if (stopping) return;
  let child;
  const restart = () => {
    if (child) children.delete(child);
    if (stopping) return;
    const timer = setTimeout(() => { retries.delete(timer); schedule(name, definition); }, 1000);
    retries.add(timer);
  };
  try {
    const { args, env } = definition();
    child = spawn(process.execPath, args, { cwd: root, env, windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'] });
    children.add(child);
    child.once('error', error => console.error(`${name}: ${error.message}`));
    child.once('close', restart);
  } catch (error) { console.error(`${name}: ${error.message}`); restart(); }
}
schedule('Guichê', () => ({
  args: [path.join(root, 'node_modules/next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', String(guichePort)],
  env: { ...process.env, GUICHE_LOCAL: '1', GUICHE_BUILD: '0', GUICHE_RETENTION_MANAGED: retentionManaged ? '1' : '0', GUICHE_DIST_DIR: process.env.GUICHE_DIST_DIR || '.next-local', NEXT_TELEMETRY_DISABLED: '1' }
}));
schedule('Laboratório', () => {
  return {
    args: [path.join(root, 'laboratorio/scripts/start-production.mjs')],
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(labPort), DB_PATH: labDb,
      PUBLIC_URL: PUBLIC_LAB_URL, BASE_PATH: '/lab', COOKIE_SECURE: '1',
      ADMIN_PASSWORD: '' }
  };
});
gateway.listen(port, process.env.HOST || '0.0.0.0', () => console.log(`Guichê e laboratório na porta ${port}; laboratório: ${PUBLIC_LAB_URL}`));
gateway.once('error', error => { console.error(error.message); stop(1); });

function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const timer of retries) clearTimeout(timer);
  gateway.close();
  const active = [...children];
  const ended = active.map(child => new Promise(resolve => { if (child.exitCode !== null) resolve(); else { child.once('close', resolve); child.kill('SIGTERM'); } }));
  Promise.race([Promise.all(ended), new Promise(resolve => setTimeout(resolve, 3000))]).then(() => process.exit(code));
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => stop());
process.on('message', message => { if (message === 'shutdown') stop(); });
