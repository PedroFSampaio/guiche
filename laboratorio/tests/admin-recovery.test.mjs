import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApplication } from '../server.mjs';

test('antiga recuperacao fica indisponivel e preserva senha, sessoes e registros', async t => {
  const basePath = process.env.TEST_BASE_PATH || '';
  const app = createApplication({ dbPath: ':memory:', demo: true, basePath });
  app.server.listen(0, '127.0.0.1'); await once(app.server, 'listening');
  t.after(() => app.close());
  const origin = `http://127.0.0.1:${app.server.address().port}${basePath}`;
  const login = await fetch(origin + '/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'Teste@12345' }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const tables = ['users', 'sessions', 'patients', 'appointments', 'audit'];
  const before = tables.map(table => app.db.prepare(`SELECT * FROM ${table}`).all());
  for (const session of ['', cookie]) {
    for (const method of ['GET', 'POST']) {
      const response = await fetch(origin + '/api/internal/admin-recovery', {
        method, headers: { Cookie: session, 'Content-Type': 'application/json', 'X-Guiche-Lab-Recovery': 'a'.repeat(64) },
        ...(method === 'POST' ? { body: JSON.stringify({ id: 1, password: 'SenhaQueNaoDeveSerAplicada123!', guicheActor: { memberId: 'admin', name: 'Admin', username: 'admin' } }) } : {}),
      });
      assert.equal(response.status, 404);
    }
  }
  tables.forEach((table, index) => assert.deepEqual(app.db.prepare(`SELECT * FROM ${table}`).all(), before[index]));
  assert.equal((await fetch(origin + '/api/me', { headers: { Cookie: cookie } })).status, 200);
  const html = await (await fetch(origin + '/app.js')).text();
  assert.ok(!html.includes('admin-recovery-link'));
});
