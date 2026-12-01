import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createApplication } from '../server.mjs';

const credentials = { name: 'Gestão de teste', username: 'gestor', password: 'SenhaFicticiaInicial123!', confirmPassword: 'SenhaFicticiaInicial123!' };
async function fixture(t, options = {}) {
  const app = createApplication({ dbPath: ':memory:', adminPassword: '', basePath: '/lab', ...options });
  app.server.listen(0, '127.0.0.1'); await once(app.server, 'listening');
  t.after(() => app.close());
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  async function call(route, body, token, headers = {}) {
    const response = await fetch(origin + '/lab/api' + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { 'X-CSRF-Token': token } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { response, data: await response.json() };
  }
  return { app, call, origin, token: (await call('/config')).data.bootstrapToken };
}

test('primeiro acesso permite cadastrar admin, retorna ao login e fecha o cadastro', async t => {
  const { app, call, token } = await fixture(t);
  assert.equal(app.db.prepare('SELECT count(*) n FROM users').get().n, 0);
  assert.equal((await call('/config')).data.bootstrap, true);
  const setup = await call('/bootstrap', credentials, token);
  assert.equal(setup.response.status, 201);
  assert.equal(setup.response.headers.get('set-cookie'), null);
  const config = (await call('/config')).data;
  assert.equal(config.bootstrap, false); assert.equal(config.bootstrapToken, undefined);
  const user = app.db.prepare('SELECT * FROM users').get();
  assert.equal(user.role, 'admin'); assert.equal(user.org_id, null); assert.equal(user.active, 1);
  assert.ok(!user.password.includes(credentials.password));
  assert.equal((await call('/bootstrap', { ...credentials, username: 'outro' }, token)).response.status, 409);
  const login = await call('/login', { username: credentials.username, password: credentials.password });
  assert.equal(login.response.status, 200);
  assert.match(login.response.headers.get('set-cookie'), /HttpOnly; SameSite=Strict; Path=\/lab\//);
  const me = await call('/me', undefined, undefined, { Cookie: login.response.headers.get('set-cookie').split(';')[0] });
  assert.equal(me.data.user.role, 'admin');
});

test('cadastro valida dados, confirmação de senha, token e origem antes de criar usuário', async t => {
  const { app, call, token } = await fixture(t);
  assert.equal((await call('/bootstrap', credentials)).response.status, 403);
  assert.equal((await call('/bootstrap', credentials, 'outro-token')).response.status, 403);
  assert.equal((await call('/bootstrap', credentials, token, { Origin: 'https://evil.example' })).response.status, 403);
  for (const body of [
    { ...credentials, name: '' }, { ...credentials, username: 'a' }, { ...credentials, username: 'nome inválido' },
    { ...credentials, password: 'curta', confirmPassword: 'curta' }, { ...credentials, confirmPassword: 'diferente' },
    { ...credentials, password: ' senha-com-espacos-123 ', confirmPassword: ' senha-com-espacos-123 ' },
  ]) assert.equal((await call('/bootstrap', body, token)).response.status, 400);
  assert.equal(app.db.prepare('SELECT count(*) n FROM users').get().n, 0);
});

test('dois cadastros simultâneos em instâncias distintas criam somente um administrador', async t => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'lab-first-admin-'));
  const dbPath = path.join(directory, 'agenda.sqlite');
  const first = await fixture(t, { dbPath });
  const second = await fixture(t, { dbPath });
  const replies = await Promise.all([
    first.call('/bootstrap', credentials, first.token),
    second.call('/bootstrap', { ...credentials, username: 'segundo' }, second.token),
  ]);
  assert.deepEqual(replies.map(reply => reply.response.status).sort(), [201, 409]);
  assert.equal(first.app.db.prepare("SELECT count(*) n FROM users WHERE role='admin'").get().n, 1);
});

test('usuários de UBS e laboratório não impedem primeiro admin e seus dados são preservados', async t => {
  const { app, call, token } = await fixture(t);
  app.db.prepare("INSERT INTO orgs(id,name,type,address) VALUES(1,'UBS Teste','ubs','Local')").run();
  app.db.prepare("INSERT INTO users(name,username,password,role,org_id) VALUES('UBS','ubs','hash-anterior','ubs',1)").run();
  app.db.prepare("INSERT INTO orgs(id,name,type,address) VALUES(2,'Laboratório Teste','lab','Local')").run();
  app.db.prepare("INSERT INTO users(name,username,password,role,org_id) VALUES('Laboratório','laboratorio','hash-anterior','lab',2)").run();
  app.db.prepare("INSERT INTO patients(name,cpf,birth,created_org) VALUES('Paciente Fictício','52998224725','1990-01-01',1)").run();
  const users = app.db.prepare('SELECT * FROM users').all();
  const patients = app.db.prepare('SELECT * FROM patients').all();
  assert.equal((await call('/config')).data.bootstrap, true);
  assert.equal((await call('/bootstrap', { ...credentials, username: 'ubs' }, token)).response.status, 409);
  assert.equal((await call('/bootstrap', credentials, token)).response.status, 201);
  assert.deepEqual(app.db.prepare("SELECT * FROM users WHERE role!='admin'").all(), users);
  assert.deepEqual(app.db.prepare('SELECT * FROM patients').all(), patients);
});

test('admin existente mesmo desativado mantém o login; admin removido não conta como cadastro válido', async t => {
  const { app, call } = await fixture(t, { adminPassword: 'SenhaExistente123!' });
  const user = app.db.prepare('SELECT * FROM users').get();
  app.db.prepare('UPDATE users SET active=0 WHERE id=?').run(user.id);
  assert.equal((await call('/config')).data.bootstrap, false);
  assert.equal((await call('/bootstrap', credentials, 'qualquer')).response.status, 409);
  assert.equal(app.db.prepare('SELECT password FROM users WHERE id=?').get(user.id).password, user.password);
  app.db.prepare('UPDATE users SET deleted=1 WHERE id=?').run(user.id);
  assert.equal((await call('/config')).data.bootstrap, true);
});

test('reiniciar banco vazio ou já configurado não duplica exames nem redefine administrador', async t => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'lab-setup-restart-'));
  const dbPath = path.join(directory, 'agenda.sqlite');
  const first = createApplication({ dbPath, adminPassword: '' });
  const count = first.db.prepare('SELECT count(*) n FROM exams').get().n;
  first.db.close();
  const { app, call, token } = await fixture(t, { dbPath });
  assert.equal(app.db.prepare('SELECT count(*) n FROM exams').get().n, count);
  await call('/bootstrap', credentials, token);
  const hash = app.db.prepare("SELECT password FROM users WHERE role='admin'").get().password;
  const reopened = createApplication({ dbPath, adminPassword: 'OutraSenhaNaoDeveTrocar123' });
  assert.equal(reopened.db.prepare("SELECT password FROM users WHERE role='admin'").get().password, hash);
  reopened.db.close();
});
