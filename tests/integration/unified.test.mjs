import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, existsSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApplication } from '../../laboratorio/server.mjs';
import { prepareLabAdministrator } from '../../scripts/lab-bootstrap.mjs';
import { createServiceGateway } from '../../scripts/service-gateway.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
function temporary(t) {
  const base = path.join(root, 'work'); mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(path.join(base, 'integration-'));
  t.after(() => {
    if (path.dirname(path.resolve(dir)) !== path.resolve(base) || !path.basename(dir).startsWith('integration-')) throw Error('Diretório temporário inválido.');
    rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  });
  return dir;
}
const listen = async (server, port = 0) => { server.listen(port, '127.0.0.1'); await once(server, 'listening'); return server.address().port; };
async function freePort() { const server = http.createServer(); const port = await listen(server); await new Promise(resolve => server.close(resolve)); return port; }
function rawRequest(url, { data, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request(url, { method: data === undefined ? 'GET' : 'POST', headers: { ...headers, ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) } }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk)); response.on('error', reject);
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString();
        resolve({ status: response.statusCode, json: response.headers['content-type']?.includes('application/json') ? JSON.parse(text) : null,
          headers: { get: name => response.headers[name.toLowerCase()] ?? null, getSetCookie: () => response.headers['set-cookie'] || [] } });
      });
    });
    request.setTimeout(2000, () => request.destroy(Error('Timeout'))); request.on('error', reject);
    request.end(data === undefined ? undefined : JSON.stringify(data));
  });
}

test('Administrador inicial usa senha aleatória privada e não troca acessos existentes', async t => {
  const dataDir = temporary(t), dbPath = path.join(dataDir, 'agenda.sqlite');
  const first = prepareLabAdministrator({ dbPath, dataDir });
  assert.equal(first.username, 'admin'); assert.ok(first.password.length >= 32);
  assert.deepEqual(prepareLabAdministrator({ dbPath, dataDir }), first);
  if (process.platform !== 'win32') assert.equal(statSync(first.credentialFile).mode & 0o777, 0o600);
  const app = createApplication({ dbPath, adminUsername: first.username, adminPassword: first.password });
  assert.equal(app.db.prepare('SELECT username,role FROM users').get().username, 'admin');
  assert.equal(app.db.prepare('SELECT count(*) n FROM patients').get().n, 0);
  const hash = app.db.prepare('SELECT password FROM users').get().password;
  await app.close();
  assert.deepEqual(prepareLabAdministrator({ dbPath, dataDir, password: 'OutraSenhaQueNaoDeveSubstituir' }), { initialized: true });
  const reopened = createApplication({ dbPath, adminPassword: 'OutraSenhaQueNaoDeveSubstituir' });
  assert.equal(reopened.db.prepare('SELECT password FROM users').get().password, hash);
  await reopened.close();
});

test('Senha definida pelo ambiente dispensa arquivo; bancos de instalações anteriores são preservados', async t => {
  const dataDir = temporary(t), dbPath = path.join(dataDir, 'agenda.sqlite');
  const supplied = prepareLabAdministrator({ dbPath, dataDir, username: 'gestor_anterior', password: 'SenhaFicticiaDefinida2026!' });
  assert.equal(supplied.generated, false);
  assert.equal(existsSync(path.join(dataDir, 'initial-admin.json')), false);
  const app = createApplication({ dbPath, adminUsername: supplied.username, adminPassword: supplied.password }); await app.close();
  assert.deepEqual(prepareLabAdministrator({ dbPath, dataDir }), { initialized: true });
  const reopened = createApplication({ dbPath });
  assert.equal(reopened.db.prepare('SELECT username FROM users').get().username, 'gestor_anterior'); await reopened.close();
});

test('Encaminhamento de produção mantém fronteiras de rotas e a falha de um serviço não derruba o outro', async t => {
  let rootCalls = 0;
  const guiche = http.createServer((req, res) => { rootCalls++; res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': ['guiche_session=ficticio; Path=/', 'outro=ficticio; Path=/'] }); res.end(JSON.stringify({ route: req.url, host: req.headers.host, origin: req.headers.origin })); });
  const guichePort = await listen(guiche); t.after(() => new Promise(resolve => guiche.close(resolve)));
  const labPort = await freePort();
  const gateway = createServiceGateway({ guichePort, labPort }); const port = await listen(gateway);
  t.after(() => new Promise(resolve => gateway.close(resolve)));
  const origin = `http://127.0.0.1:${port}`;
  const rootReply = await rawRequest(origin + '/api/auth?teste=1', { headers: { Host: 'chat.saomanuel.sp.gov.br', Origin: 'https://chat.saomanuel.sp.gov.br' } });
  assert.equal(rootReply.headers.getSetCookie().length, 2);
  assert.deepEqual(rootReply.json, { route: '/api/auth?teste=1', host: 'chat.saomanuel.sp.gov.br', origin: 'https://chat.saomanuel.sp.gov.br' });
  assert.equal((await fetch(origin + '/lab/api/me')).status, 502);
  assert.equal(rootCalls, 1);
  assert.equal((await fetch(origin + '/laboratorio')).status, 200);
});

test('Inicializador integrado preserva login, dados e administrador após reiniciar os três processos', async t => {
  assert.ok(existsSync(path.join(root, '.next-local/BUILD_ID')), 'Execute npm run build antes deste teste.');
  const directory = temporary(t);
  const port = await freePort(), guichePort = await freePort(), labPort = await freePort();
  const env = { ...process.env, HOST: '127.0.0.1', PORT: String(port), GUICHE_INTERNAL_PORT: String(guichePort), LAB_INTERNAL_PORT: String(labPort), GUICHE_DATA_DIR: path.join(directory, 'guiche'), LAB_DATA_DIR: path.join(directory, 'lab'), GUICHE_ADMIN_USER: 'admin', GUICHE_ADMIN_PASSWORD: 'GuicheFicticio2026!', GUICHE_PUBLIC_ORIGIN: 'https://chat.saomanuel.sp.gov.br' };
  delete env.LAB_ADMIN_PASSWORD; delete env.LAB_ADMIN_USER;
  let child, log = '';
  const origin = `http://127.0.0.1:${port}`;
  async function request(route, data, cookie = '', csrf = '') {
    return rawRequest(origin + route, { data, headers: { Host: 'chat.saomanuel.sp.gov.br', Origin: 'https://chat.saomanuel.sp.gov.br', Cookie: cookie, 'X-CSRF-Token': csrf } });
  }
  async function start() {
    child = spawn(process.execPath, [path.join(root, 'scripts/start-unified.mjs')], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    child.stdout.on('data', data => { log += data; }); child.stderr.on('data', data => { log += data; });
    let ready = false;
    for (let attempt = 0; attempt < 150; attempt++) {
      if (child.exitCode !== null) throw Error(log);
      try { if ((await request('/api/auth')).status === 200 && (await request('/lab/api/config')).status === 200) { ready = true; break; } } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(ready, 'Os serviços devem iniciar juntos. ' + log);
  }
  async function stop() { if (child && child.exitCode === null) { const ended = once(child, 'exit'); child.send('shutdown'); await ended; } }
  // Registered after directory cleanup, so explicitly stop in finally before cleanup runs.
  try {
    await start();
    const credentials = JSON.parse(readFileSync(path.join(directory, 'lab/initial-admin.json'), 'utf8'));
    assert.equal(credentials.username, 'admin'); assert.equal(log.includes(credentials.password), false);
    let g = await request('/api/auth', { action: 'login', username: 'admin', password: env.GUICHE_ADMIN_PASSWORD }); assert.equal(g.status, 200);
    let l = await request('/lab/api/login', credentials); assert.equal(l.status, 200);
    const gc = g.headers.getSetCookie()[0].split(';')[0], lc = l.headers.getSetCookie()[0].split(';')[0];
    assert.match(l.headers.getSetCookie()[0], /; Secure/); assert.match(l.headers.getSetCookie()[0], /; Path=\/lab\//);
    const both = gc + '; ' + lc;
    assert.equal((await request('/api/queue', { action: 'create', name: 'Paciente Fictício Preservado', service: 'AC' }, both)).status, 200);
    assert.equal((await request('/lab/api/me', undefined, gc)).status, 401);
    assert.equal((await request('/api/queue', undefined, lc)).status, 401);
    const labMe = (await request('/lab/api/me', undefined, both)).json;
    assert.equal(labMe.user.role, 'admin');
    assert.equal((await request('/lab/initial-admin.json', undefined, both)).status, 404);
    assert.equal((await request('/.lab-data/initial-admin.json', undefined, both)).status, 404);
    assert.equal((await request('/lab')).headers.get('location'), '/lab/');
    await stop();
    env.LAB_ADMIN_PASSWORD = 'OutraSenhaFicticiaQueNaoDeveTrocar';
    env.GUICHE_ADMIN_PASSWORD = 'OutraSenhaGuicheQueNaoDeveTrocar';
    await start();
    assert.equal((await request('/api/queue', undefined, both)).json.patients.length, 1);
    assert.equal((await request('/lab/api/me', undefined, both)).status, 200);
    assert.equal((await request('/lab/api/login', credentials)).status, 200);
    assert.equal((await request('/lab/api/logout', {}, both, labMe.csrf)).status, 200);
    assert.equal((await request('/api/queue', undefined, both)).status, 200);
  } finally { await stop(); }
});
