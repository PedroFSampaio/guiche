import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { createApplication } from '../server.mjs';

async function fixture(t, secret = randomBytes(32).toString('hex')) {
  const app = createApplication({ dbPath: ':memory:', demo: true, basePath: '/lab', recoverySecret: secret });
  app.server.listen(0, '127.0.0.1'); await once(app.server, 'listening');
  t.after(() => app.close());
  const base = `http://127.0.0.1:${app.server.address().port}/lab/api`;
  const call = async (route, body, key, cookie) => {
    const response = await fetch(base + route, { method: body ? 'POST' : 'GET',
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(key ? { 'X-Guiche-Lab-Recovery': key } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { response, data: await response.json() };
  };
  return { app, call, secret };
}
const actor = { memberId: 'guiche-admin-id', name: 'Gestão Guichê', username: 'guiche-admin' };
const newPassword = 'NovaSenhaFicticiaRecuperada123!';

test('recuperação interna é fechada sem segredo ou com segredo inválido, mesmo com sessão do lab', async t => {
  const disabled = await fixture(t, '');
  assert.equal((await disabled.call('/internal/admin-recovery', undefined, 'a'.repeat(64))).response.status, 404);
  const { call, secret } = await fixture(t);
  const login = await call('/login', { username: 'admin', password: 'Teste@12345' });
  const cookie = login.response.headers.get('set-cookie').split(';')[0];
  for (const key of [undefined, 'x', 'b'.repeat(64)]) {
    assert.equal((await call('/internal/admin-recovery', undefined, key, cookie)).response.status, 404);
    assert.equal((await call('/internal/admin-recovery', { id: 1, password: newPassword, guicheActor: actor }, key, cookie)).response.status, 404);
  }
  const list = await call('/internal/admin-recovery', undefined, secret);
  assert.equal(list.response.status, 200);
  assert.deepEqual(Object.keys(list.data.administrators[0]).sort(), ['active', 'id', 'name', 'username']);
  assert.ok(!JSON.stringify((await call('/config')).data).includes(secret));
});

test('recuperação reativa admin, revoga suas sessões e preserva outros acessos, pacientes e histórico', async t => {
  const { app, call, secret } = await fixture(t);
  const admin = app.db.prepare("SELECT * FROM users WHERE role='admin'").get();
  const oldSession = (await call('/login', { username: 'admin', password: 'Teste@12345' })).response.headers.get('set-cookie').split(';')[0];
  const ubsSession = (await call('/login', { username: 'ubs1', password: 'Teste@12345' })).response.headers.get('set-cookie').split(';')[0];
  const before = Object.fromEntries(['patients','appointments','appointment_exams','orgs','transfers'].map(table => [table, app.db.prepare(`SELECT * FROM ${table}`).all()]));
  const otherUsers = app.db.prepare('SELECT * FROM users WHERE id<>?').all(admin.id);
  app.db.prepare('UPDATE users SET active=0 WHERE id=?').run(admin.id);
  const reset = await call('/internal/admin-recovery', { id: admin.id, password: newPassword, guicheActor: actor }, secret);
  assert.equal(reset.response.status, 200); assert.equal(reset.data.username, 'admin');
  assert.equal((await call('/me', undefined, undefined, oldSession)).response.status, 401);
  assert.equal((await call('/me', undefined, undefined, ubsSession)).response.status, 200);
  assert.equal((await call('/login', { username: 'admin', password: 'Teste@12345' })).response.status, 401);
  assert.equal((await call('/login', { username: 'admin', password: newPassword })).response.status, 200);
  for (const [table, rows] of Object.entries(before)) assert.deepEqual(app.db.prepare(`SELECT * FROM ${table}`).all(), rows);
  assert.deepEqual(app.db.prepare('SELECT * FROM users WHERE id<>?').all(admin.id), otherUsers);
  const audit = app.db.prepare("SELECT details FROM audit WHERE action='admin_recovered'").get();
  assert.deepEqual(JSON.parse(audit.details).authorizedBy, { system: 'guiche', ...actor });
  assert.ok(!audit.details.includes(newPassword));
});

test('recuperação recusa senha fraca, usuário não administrativo e conta removida', async t => {
  const { app, call, secret } = await fixture(t);
  const admin = app.db.prepare("SELECT id,password FROM users WHERE role='admin'").get();
  const ubs = app.db.prepare("SELECT id FROM users WHERE role='ubs'").get();
  assert.equal((await call('/internal/admin-recovery', { id: admin.id, password: 'curta', guicheActor: actor }, secret)).response.status, 400);
  assert.equal((await call('/internal/admin-recovery', { id: ubs.id, password: newPassword, guicheActor: actor }, secret)).response.status, 404);
  assert.equal((await call('/internal/admin-recovery', { id: admin.id, password: newPassword }, secret)).response.status, 400);
  app.db.prepare('UPDATE users SET deleted=1 WHERE id=?').run(admin.id);
  assert.equal((await call('/internal/admin-recovery', { id: admin.id, password: newPassword, guicheActor: actor }, secret)).response.status, 404);
  assert.equal(app.db.prepare('SELECT password FROM users WHERE id=?').get(admin.id).password, admin.password);
});
