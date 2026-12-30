import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApplication } from '../../laboratorio/server.mjs';

import { createServiceGateway } from '../../scripts/service-gateway.mjs';
import { DatabaseSync } from 'node:sqlite';
import { unzipSync, strFromU8 } from 'fflate';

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
        resolve({ status: response.statusCode, raw: Buffer.concat(chunks), json: response.headers['content-type']?.includes('application/json') ? JSON.parse(text) : null,
          headers: { get: name => response.headers[name.toLowerCase()] ?? null, getSetCookie: () => response.headers['set-cookie'] || [] } });
      });
    });
    request.setTimeout(2000, () => request.destroy(Error('Timeout'))); request.on('error', reject);
    request.end(data === undefined ? undefined : JSON.stringify(data));
  });
}

test('Instalação nova aguarda cadastro pela página sem gerar credenciais em arquivo', async t => {
  const dataDir = temporary(t), dbPath = path.join(dataDir, 'agenda.sqlite');
  const app = createApplication({ dbPath, adminPassword: '' });
  assert.equal(app.db.prepare('SELECT count(*) n FROM users').get().n, 0);
  assert.equal(app.db.prepare('SELECT count(*) n FROM patients').get().n, 0);
  assert.equal(existsSync(path.join(dataDir, 'initial-admin.json')), false);
  await app.close();
  const reopened = createApplication({ dbPath, adminPassword: '' });
  assert.equal(reopened.db.prepare('SELECT count(*) n FROM users').get().n, 0);
  assert.equal(reopened.db.prepare('SELECT count(*) n FROM exams').get().n, 6);
  await reopened.close();
});

test('Inicialização limpa atendimentos e chat vencidos antes de qualquer acesso HTTP', async t => {
  const directory = temporary(t), data = path.join(directory, 'guiche'); mkdirSync(data);
  const file = path.join(data, 'guiche.sqlite'), db = new DatabaseSync(file), now = Date.now();
  db.exec(`CREATE TABLE unit_state(id TEXT PRIMARY KEY,version INTEGER DEFAULT 0 NOT NULL,data TEXT NOT NULL);
    CREATE TABLE chat_messages(id INTEGER PRIMARY KEY AUTOINCREMENT,sender TEXT NOT NULL,sender_name TEXT NOT NULL,recipient TEXT NOT NULL,body TEXT NOT NULL,created INTEGER NOT NULL,client_id TEXT NOT NULL,UNIQUE(sender,client_id));`);
  db.prepare('INSERT INTO unit_state(id,data) VALUES (?,?)').run('unit', JSON.stringify({ members: [{email:'ficticio',role:'admin'}], counters: {} }));
  for (const [id,created] of [['expired',now-86400001],['keep',now]]) {
    db.prepare('INSERT INTO unit_state(id,data) VALUES (?,?)').run('p:'+id, JSON.stringify({id,created,day:'2026-12-07'}));
    db.prepare("INSERT INTO chat_messages(sender,sender_name,recipient,created,body,client_id) VALUES ('ficticio','Equipe','general',?,?,?)").run(created,id,id);
  }
  db.close();
  const ports = await Promise.all([freePort(),freePort(),freePort()]);
  const child = spawn(process.execPath, [path.join(root,'scripts/start-unified.mjs')], { cwd: root, env: {...process.env,PORT:String(ports[0]),GUICHE_INTERNAL_PORT:String(ports[1]),LAB_INTERNAL_PORT:String(ports[2]),HOST:'127.0.0.1',GUICHE_DATA_DIR:data,LAB_DATA_DIR:path.join(directory,'lab')}, windowsHide:true, stdio:['ignore','pipe','pipe','ipc'] });
  let log=''; child.stdout.on('data',d=>{log+=d;});child.stderr.on('data',d=>{log+=d;});
  try {
    for(let i=0;i<150&&!log.includes('Guichê e laboratório na porta');i++) { assert.equal(child.exitCode,null,log); await new Promise(r=>setTimeout(r,100)); }
    assert.ok(log.includes('Guichê e laboratório na porta'),log);
    const read = new DatabaseSync(file,{readOnly:true});
    try {
      assert.deepEqual(read.prepare("SELECT id FROM unit_state WHERE id GLOB 'p:*'").all().map(r=>r.id),['p:keep']);
      assert.deepEqual(read.prepare('SELECT body FROM chat_messages').all().map(r=>r.body),['keep']);
      assert.equal(JSON.parse(read.prepare("SELECT data FROM unit_state WHERE id='unit'").get().data).members[0].email,'ficticio');
    } finally { read.close(); }
  } finally { if(child.exitCode===null){const ended=once(child,'exit');child.send('shutdown');await ended;} }
});

test('Instalação anterior preserva o administrador e não redefine a senha', async t => {
  const dataDir = temporary(t), dbPath = path.join(dataDir, 'agenda.sqlite');
  const app = createApplication({ dbPath, adminUsername: 'gestor_anterior', adminPassword: 'SenhaFicticiaDefinida2026!' });
  const hash = app.db.prepare('SELECT password FROM users').get().password;
  await app.close();
  const reopened = createApplication({ dbPath, adminPassword: '' });
  assert.equal(reopened.db.prepare('SELECT username FROM users').get().username, 'gestor_anterior');
  assert.equal(reopened.db.prepare('SELECT password FROM users').get().password, hash);
  assert.equal(existsSync(path.join(dataDir, 'initial-admin.json')), false);
  await reopened.close();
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

test('Encaminhador isola cookies nos dois sentidos e serve o portal mesmo sem Next', async t => {
  const mock = (own, foreign) => http.createServer((req, res) => {
    res.writeHead(200, {'Set-Cookie': [own + '=; Max-Age=0', foreign + '=; Max-Age=0']});
    res.end(req.headers.cookie || '');
  });
  const g = mock('guiche_session','agenda_session'), l = mock('agenda_session','guiche_session');
  const gateway = createServiceGateway({guichePort: await listen(g), labPort: await listen(l)});
  t.after(() => { gateway.close(); if (g.listening) g.close(); l.close(); });
  const origin = 'http://127.0.0.1:' + await listen(gateway);
  const headers = {Cookie:'agenda_session=l; outro=x; guiche_session=g'};
  for (const [url, name, value] of [['/api/auth','guiche_session','g'],['/lab/api/me','agenda_session','l']]) {
    const reply = await rawRequest(origin+url, {headers});
    assert.equal(reply.raw.toString(), name+'='+value);
    assert.deepEqual(reply.headers.getSetCookie(), [name+'=; Max-Age=0']);
  }
  assert.equal((await rawRequest(origin+'/guiche', {headers})).raw.length, 0);
  await new Promise(resolve=>g.close(resolve));
  assert.equal((await rawRequest(origin+'/guiche')).status, 502);
  assert.equal((await rawRequest(origin+'/lab/api/me',{headers})).status, 200);
  const home = await rawRequest(origin+'/', {headers});
  assert.equal(home.status, 200);
  assert.ok(home.raw.toString().includes('Portal Saúde'));
  const tag = home.headers.get('etag');
  assert.ok(tag);
  const cached = await rawRequest(origin+'/', {headers:{'If-None-Match':tag}});
  assert.equal(cached.status, 304);
  assert.equal(cached.raw.length, 0);
  assert.equal((await rawRequest(origin+'/pedidos',{headers:{'If-None-Match':tag}})).status, 200);
  assert.equal((await rawRequest(origin+'/?panel=tv',{headers:{'If-None-Match':tag}})).status, 307);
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
    const hub=await request('/');
    assert.equal(hub.status,200);assert.match(hub.headers.get('content-type'),/text\/html/);
    const hubHtml=hub.raw.toString('utf8');
    assert.ok(hubHtml.includes('Portal Saúde'));
    for(const route of ['/guiche','/lab/','/pedidos'])assert.ok(hubHtml.includes('href="'+route+'"'));
    assert.ok(hubHtml.includes('<h2>Laboratório</h2>'));
    assert.equal(hub.headers.getSetCookie().length,0);
    const guichePage=await request('/guiche');assert.equal(guichePage.status,200);
    assert.ok(guichePage.raw.toString().includes('Bem-vindo de volta.'));
    assert.equal((await request('/guiche/')).headers.get('location'),'/guiche');
    const legacyTV=await request('/?panel=tv');assert.equal(legacyTV.status,307);assert.equal(legacyTV.headers.get('location'),'/guiche?panel=tv');
    const pedidosPage=await request('/pedidos');assert.equal(pedidosPage.status,200);assert.ok(pedidosPage.raw.toString('utf8').includes('Em breve'));
    assert.equal((await request('/pedidos/api/auth')).status,404);
    assert.equal((await request('/pedidos/api/login',{username:'admin',password:'Ficticio-sem-login'})).status,404);
    assert.equal((await request('/portal/favicon.svg')).status,200);
    const labPage=await request('/lab/');assert.equal(labPage.status,200);assert.ok(labPage.raw.toString().includes('Agenda Municipal'));
    const credentials = { username: 'gestor-web', password: 'SenhaFicticiaCadastradaNaPagina123!' };
    const setup = (await request('/lab/api/config')).json;
    assert.equal(setup.bootstrap, true);
    assert.equal(existsSync(path.join(directory, 'lab/initial-admin.json')), false);
    assert.equal((await request('/lab/api/bootstrap', { ...credentials, name: 'Gestor cadastrado na página', confirmPassword: credentials.password }, '', setup.bootstrapToken)).status, 201);
    assert.equal((await request('/lab/api/config')).json.bootstrap, false);
    assert.equal(log.includes(credentials.password), false);
    let g = await request('/api/auth', { action: 'login', username: 'admin', password: env.GUICHE_ADMIN_PASSWORD }); assert.equal(g.status, 200);
    let l = await request('/lab/api/login', credentials); assert.equal(l.status, 200);
    const gc = g.headers.getSetCookie()[0].split(';')[0], lc = l.headers.getSetCookie()[0].split(';')[0];
    assert.match(l.headers.getSetCookie()[0], /; Secure/); assert.match(l.headers.getSetCookie()[0], /; Path=\/lab\//);
    const both = gc + '; ' + lc;
    for (const reply of [g, l]) {
      const cookie = reply.headers.getSetCookie()[0];
      for (const attribute of ['HttpOnly', 'SameSite=Strict', 'Secure']) assert.ok(cookie.includes(attribute));
      assert.match(reply.headers.get('cache-control'), /no-store/);
    }
    assert.match(g.headers.getSetCookie()[0], /^guiche_session=.*; Path=\/;/);
    assert.match(lc, /^agenda_session=/);
    for (const cookie of ['', lc]) {
      assert.equal((await request('/api/auth', undefined, cookie)).json.me, null);
      assert.equal((await request('/api/chat?summary=1', undefined, cookie)).status, 401);
      assert.equal((await request('/api/queue?export=xlsx', undefined, cookie)).status, 401);
      const denied = await request('/api/queue', {action:'create', name:'Teste isolado', service:'AC'}, cookie);
      assert.ok([400, 401].includes(denied.status));
      assert.match(denied.json.error, /Entre na sua conta/);
    }
    for (const cookie of ['', gc]) {
      assert.equal((await request('/lab/api/me', undefined, cookie)).status, 401);
      assert.equal((await request('/lab/api/logout', {}, cookie)).status, 401);
    }
    await Promise.all([both, lc + '; ' + gc].map(async cookie => {
      const [chat, me, lab, home, future] = await Promise.all(
        ['/api/chat?summary=1', '/api/auth', '/lab/api/me', '/', '/pedidos'].map(url => request(url, undefined, cookie))
      );
      assert.equal(chat.status, 200);
      assert.equal(me.json.me.username, 'admin');
      assert.equal(lab.json.user.username, credentials.username);
      for (const page of [home, future]) {
        assert.equal(page.headers.getSetCookie().length, 0);
        assert.doesNotMatch(page.raw.toString(), /guiche_session|agenda_session|gestor-web/);
      }
    }));
    assert.equal((await request('/lab/api/logout', {}, both)).status, 403);
    assert.equal((await request('/lab/api/me', undefined, lc)).status, 200);
    const authenticatedHub=await request('/',undefined,both);
    assert.equal(authenticatedHub.status,200);assert.ok(authenticatedHub.raw.toString('utf8').includes('Portal Saúde'));
    assert.equal(authenticatedHub.headers.getSetCookie().length,0);
    assert.equal((await request('/api/queue', { action: 'create', name: 'Paciente Fictício Preservado', service: 'AC' }, both)).status, 200);
    const queue = await request('/api/queue', undefined, both);
    const etag = queue.headers.get('etag');
    assert.ok(etag);
    const pendingWorkbook=request('/api/queue?export=xlsx&day='+queue.json.day,undefined,both);
    assert.equal((await request('/api/queue',undefined,both)).status,200);
    const workbook=await pendingWorkbook;assert.equal(workbook.status,200);
    assert.match(workbook.headers.get('content-type'),/spreadsheetml/);
    assert.ok(strFromU8(unzipSync(workbook.raw)['xl/worksheets/sheet1.xml']).includes('Paciente Fictício Preservado'));
    const conditional = await rawRequest(`http://127.0.0.1:${port}/api/queue`, { headers: { host: 'chat.saomanuel.sp.gov.br', cookie: both, 'if-none-match': etag } });
    assert.equal(conditional.status, 304);
    assert.equal((await rawRequest(`http://127.0.0.1:${port}/api/queue`, { headers: { host: 'chat.saomanuel.sp.gov.br', 'if-none-match': etag } })).status, 401);
    assert.equal((await request('/lab/api/me', undefined, gc)).status, 401);
    assert.equal((await request('/api/queue', undefined, lc)).status, 401);
    const labMe = (await request('/lab/api/me', undefined, both)).json;
    assert.equal(labMe.user.role, 'admin');
    // Both recovery APIs must remain unavailable, including to administrators.
    for (const session of ['', gc, both]) {
      assert.equal((await request('/api/lab-admin', undefined, session)).status, 404);
      assert.equal((await request('/api/lab-admin', { id: labMe.user.id, currentPassword: env.GUICHE_ADMIN_PASSWORD, password: 'NaoAlterarSenha123!', confirmPassword: 'NaoAlterarSenha123!' }, session)).status, 404);
      assert.equal((await request('/lab/api/internal/admin-recovery', undefined, session)).status, 404);
      assert.equal((await request('/lab/api/internal/admin-recovery', { id: labMe.user.id, password: 'NaoAlterarSenha123!' }, session)).status, 404);
    }
    assert.equal((await request('/lab/api/me', undefined, both)).status, 200);
    assert.equal((await request('/lab/api/login', credentials)).status, 200);
    assert.equal((await request('/lab/initial-admin.json', undefined, both)).status, 404);
    assert.equal((await request('/.lab-data/initial-admin.json', undefined, both)).status, 404);
    assert.equal((await request('/lab')).headers.get('location'), '/lab/');
    await stop();
    env.LAB_ADMIN_PASSWORD = 'OutraSenhaFicticiaQueNaoDeveTrocar';
    env.GUICHE_ADMIN_PASSWORD = 'OutraSenhaGuicheQueNaoDeveTrocar';
    await start();
    assert.equal((await request('/lab/api/config')).json.bootstrap, false);
    assert.equal((await request('/api/queue', undefined, both)).json.patients.length, 1);
    assert.equal((await request('/lab/api/me', undefined, both)).status, 200);
    assert.equal((await request('/lab/api/login', credentials)).status, 200);
    assert.equal((await request('/lab/api/logout', {}, both, labMe.csrf)).status, 200);
    assert.equal((await request('/lab/api/me', undefined, both)).status, 401);
    const newLab = await request('/lab/api/login', credentials);
    const active = gc + '; ' + newLab.headers.getSetCookie()[0].split(';')[0];
    assert.equal((await request('/api/queue', undefined, both)).status, 200);
    assert.equal((await request('/api/auth',{action:'logout'},active)).status,200);
    assert.equal((await request('/lab/api/me', undefined, active)).status, 200);
    assert.equal((await request('/api/chat', undefined, active)).status, 401);
    assert.equal((await request('/api/queue?export=xlsx', undefined, active)).status, 401);
    assert.equal((await request('/api/queue',undefined,gc)).status,401);
    assert.equal((await request('/guiche')).status,200);

    // Advance only the session deadlines in the disposable test databases.
    function expireSessions(file) {
      const db = new DatabaseSync(path.join(directory, file));
      try { assert.ok(db.prepare('UPDATE sessions SET expires = ?').run(Date.now() - 1000).changes > 0); }
      finally { db.close(); }
    }
    const loginAgain = await request('/api/auth', {action:'login', username:'admin', password:'GuicheFicticio2026!'});
    assert.equal(loginAgain.status, 200);
    const renewed = loginAgain.headers.getSetCookie()[0].split(';')[0];
    const labCookie = newLab.headers.getSetCookie()[0].split(';')[0];
    const pair = renewed + '; ' + labCookie;
    expireSessions('guiche/guiche.sqlite');
    assert.equal((await request('/api/queue', undefined, pair)).status, 401);
    assert.equal((await request('/lab/api/me', undefined, pair)).status, 200);
    const nextLogin = await request('/api/auth', {action:'login', username:'admin', password:'GuicheFicticio2026!'});
    assert.equal(nextLogin.status, 200);
    const nextPair = nextLogin.headers.getSetCookie()[0].split(';')[0] + '; ' + labCookie;
    expireSessions('lab/agenda.sqlite');
    assert.equal((await request('/lab/api/me', undefined, nextPair)).status, 401);
    assert.equal((await request('/api/queue', undefined, nextPair)).status, 200);
  } finally { await stop(); }
});
