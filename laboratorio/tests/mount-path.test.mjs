import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { createApplication, normalizeBasePath } from '../server.mjs';
import { createTestGateway } from '../scripts/integration-gateway.mjs';

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}
async function fixture(t, options = {}) {
  const app = createApplication({ dbPath: ':memory:', demo: true, basePath: '/lab', ...options });
  t.after(() => app.close());
  return { app, origin: await listen(app.server) };
}
const post = (origin, route, data, headers = {}) => fetch(origin + route, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(data)
});
async function login(origin, username = 'admin') {
  const response = await post(origin, '/lab/api/login', { username, password: 'Teste@12345' });
  assert.equal(response.status, 200);
  const setCookie = response.headers.get('set-cookie');
  const cookie = setCookie.split(';')[0];
  const me = await fetch(origin + '/lab/api/me', { headers: { Cookie: cookie } });
  assert.equal(me.status, 200);
  return { cookie, setCookie, ...(await me.json()) };
}

test('Prefixo é normalizado e rejeita domínio, consulta, espaços e escapes de caminho', () => {
  for (const [input, expected] of [['', ''], ['/', ''], ['/lab', '/lab'], ['/lab/', '/lab'], ['/saude/lab', '/saude/lab']])
    assert.equal(normalizeBasePath(input), expected);
  for (const input of ['lab', '//lab', '/lab//', '/lab/../api', '/lab?x=1', '/lab#x', '/lab%2fapi', '/lab"', 'https://example.com/lab', null])
    assert.throws(() => normalizeBasePath(input), /BASE_PATH/);
});

test('Página, CSS, JavaScript e API são servidos em /lab sem ocupar as rotas da raiz', async t => {
  const { origin } = await fixture(t);
  const redirect = await fetch(origin + '/lab?origem=teste', { redirect: 'manual' });
  assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.get('location'), '/lab/?origem=teste');
  const page = await fetch(origin + '/lab/');
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(html, /content="\/lab"/);
  assert.match(html, /href="\/lab\/style\.css"/);
  assert.match(html, /src="\/lab\/app\.js"/);
  assert.doesNotMatch(html, /\{\{AGENDA_BASE_PATH\}\}/);
  for (const [route, type] of [['/lab/app.js', 'text/javascript'], ['/lab/style.css', 'text/css']]) {
    const asset = await fetch(origin + route);
    assert.equal(asset.status, 200);
    assert.ok(asset.headers.get('content-type').startsWith(type));
    assert.ok((await asset.text()).length > 100);
  }
  const head = await fetch(origin + '/lab/', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.equal((await fetch(origin + '/lab/api/config')).status, 200);
  for (const route of ['/', '/app.js', '/style.css', '/api/config', '/laboratorio/', '/labextra/api/config', '/lab/lab/api/config'])
    assert.equal((await fetch(origin + route)).status, 404, route);
});

test('Login dos três perfis e logout usam cookie exclusivo em /lab e preservam outras sessões', async t => {
  const { origin } = await fixture(t, { secureCookies: true });
  assert.equal((await fetch(origin + '/lab/api/me', { headers: { Cookie: 'guiche_session=conta-do-guiche' } })).status, 401);
  const actors = [];
  for (const [username, role] of [['admin', 'admin'], ['ubs1', 'ubs'], ['lab1', 'lab']]) {
    const actor = await login(origin, username);
    assert.equal(actor.user.role, role);
    assert.match(actor.setCookie, /^agenda_session=/);
    assert.match(actor.setCookie, /; Path=\/lab\//);
    assert.match(actor.setCookie, /; HttpOnly/);
    assert.match(actor.setCookie, /; SameSite=Strict/);
    assert.match(actor.setCookie, /; Secure/);
    actors.push(actor);
  }
  const [admin, ubs, lab] = actors;
  const denied = await post(origin, '/lab/api/logout', {}, { Cookie: admin.cookie });
  assert.equal(denied.status, 403);
  const logout = await post(origin, '/lab/api/logout', {}, { Cookie: `guiche_session=conta-do-guiche; ${admin.cookie}`, 'X-CSRF-Token': admin.csrf });
  assert.equal(logout.status, 200);
  const clear = logout.headers.get('set-cookie');
  assert.match(clear, /^agenda_session=;/);
  assert.match(clear, /; Path=\/lab\//);
  assert.match(clear, /; Max-Age=0/);
  assert.match(clear, /; Secure/);
  assert.doesNotMatch(clear, /guiche_session/);
  assert.equal((await fetch(origin + '/lab/api/me', { headers: { Cookie: admin.cookie } })).status, 401);
  for (const actor of [ubs, lab])
    assert.equal((await fetch(origin + '/lab/api/me', { headers: { Cookie: actor.cookie } })).status, 200);
  assert.equal((await fetch(origin + '/lab/api/users', { headers: { Cookie: ubs.cookie } })).status, 403);
});

test('Execução antiga na raiz continua com arquivos e cookie corretos', async t => {
  const { origin } = await fixture(t, { basePath: '', secureCookies: false });
  const html = await (await fetch(origin + '/')).text();
  assert.match(html, /href="\/style\.css"/);
  assert.match(html, /src="\/app\.js"/);
  assert.doesNotMatch(html, /\{\{/);
  assert.equal((await fetch(origin + '/api/config')).status, 200);
  const response = await post(origin, '/api/login', { username: 'admin', password: 'Teste@12345' });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('set-cookie'), /; Path=\/;/);
  assert.doesNotMatch(response.headers.get('set-cookie'), /; Secure/);
});

test('Gateway separa /lab e APIs da raiz, conserva Host e não confunde os cookies', async t => {
  const { origin: labOrigin } = await fixture(t);
  let rootCalls = 0;
  const root = http.createServer((req, res) => {
    rootCalls++;
    res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': 'guiche_session=simulacao; HttpOnly; Path=/' });
    res.end(JSON.stringify({ route: req.url, cookie: req.headers.cookie || '', host: req.headers.host, origin: req.headers.origin }));
  });
  const rootOrigin = await listen(root);
  t.after(() => new Promise(resolve => root.close(resolve)));
  const gateway = createTestGateway({ labTarget: labOrigin, guicheTarget: rootOrigin });
  const origin = await listen(gateway);
  t.after(() => new Promise(resolve => gateway.close(resolve)));
  const initial = await fetch(origin + '/api/auth');
  assert.match(initial.headers.get('set-cookie'), /^guiche_session=/);
  assert.equal((await initial.json()).route, '/api/auth');
  assert.equal((await fetch(origin + '/lab/api/me', { headers: { Cookie: 'guiche_session=simulacao' } })).status, 401);
  const actor = await login(origin);
  assert.equal(rootCalls, 1);
  const rootReply = await post(origin, '/api/auth', {}, { Cookie: 'guiche_session=simulacao', Origin: origin });
  const rootData = await rootReply.json();
  assert.equal(rootData.cookie, 'guiche_session=simulacao');
  assert.equal(rootData.host, new URL(origin).host);
  assert.equal(rootData.origin, origin);
  const redirect = await fetch(origin + '/lab', { redirect: 'manual' });
  assert.equal(redirect.headers.get('location'), '/lab/');
  const page = await (await fetch(origin + '/lab/')).text();
  assert.match(page, /src="\/lab\/app\.js"/);
  const beforeLogout = rootCalls;
  const logout = await post(origin, '/lab/api/logout', {}, { Cookie: `${actor.cookie}; guiche_session=simulacao`, 'X-CSRF-Token': actor.csrf });
  assert.equal(logout.status, 200);
  assert.equal(rootCalls, beforeLogout);
  assert.doesNotMatch(logout.headers.get('set-cookie'), /guiche_session/);
  const stillRoot = await fetch(origin + '/', { headers: { Cookie: 'guiche_session=simulacao' } });
  assert.equal((await stillRoot.json()).cookie, 'guiche_session=simulacao');
  assert.equal((await (await fetch(origin + '/laboratorio')).json()).route, '/laboratorio');
});

test('Falha do laboratório retorna 502 sem encaminhar o pedido ao Guichê', async t => {
  const unavailable = http.createServer();
  const labTarget = await listen(unavailable);
  await new Promise(resolve => unavailable.close(resolve));
  let rootCalls = 0;
  const root = http.createServer((req, res) => { rootCalls++; res.end('raiz'); });
  const rootTarget = await listen(root);
  t.after(() => new Promise(resolve => root.close(resolve)));
  const gateway = createTestGateway({ labTarget, guicheTarget: rootTarget });
  const origin = await listen(gateway);
  t.after(() => new Promise(resolve => gateway.close(resolve)));
  assert.equal((await fetch(origin + '/lab/api/config')).status, 502);
  assert.equal(rootCalls, 0);
  assert.equal(await (await fetch(origin + '/')).text(), 'raiz');
});

test('Teste local sem Guichê mostra aviso explícito e aceita somente destinos locais', async t => {
  const { origin: labOrigin } = await fixture(t);
  const gateway = createTestGateway({ labTarget: labOrigin });
  const origin = await listen(gateway);
  t.after(() => new Promise(resolve => gateway.close(resolve)));
  assert.match(await (await fetch(origin + '/')).text(), /não está conectada ao Guichê/);
  assert.equal((await fetch(origin + '/api/auth')).status, 404);
  assert.equal((await fetch(origin + '/lab/api/config')).status, 200);
  for (const target of ['https://chat.saomanuel.sp.gov.br/', 'http://example.com/', 'http://127.0.0.1:3000/lab/', 'http://user:pass@127.0.0.1:3000/'])
    assert.throws(() => createTestGateway({ labTarget: labOrigin, guicheTarget: target }), /locais/);
});
