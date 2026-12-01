import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PUBLIC_LAB_URL, productionEnvironment } from '../deployment.config.mjs';

test('Produção aponta por padrão para o laboratório HTTPS da prefeitura', () => {
  assert.equal(PUBLIC_LAB_URL, 'https://chat.saomanuel.sp.gov.br/lab/');
  assert.deepEqual(productionEnvironment(), {
    NODE_ENV: 'production', PUBLIC_URL: 'https://chat.saomanuel.sp.gov.br/lab/', BASE_PATH: '/lab', COOKIE_SECURE: '1'
  });
  assert.equal(productionEnvironment({ PUBLIC_URL: 'https://chat.saomanuel.sp.gov.br/lab' }).PUBLIC_URL, PUBLIC_LAB_URL);
});

test('Produção rejeita endereço HTTP, caminho divergente e cookies inseguros', () => {
  for (const PUBLIC_URL of ['http://chat.saomanuel.sp.gov.br/lab/', 'https://user:password@chat.saomanuel.sp.gov.br/lab/', 'https://chat.saomanuel.sp.gov.br/lab/?x=1', 'https://chat.saomanuel.sp.gov.br/lab/#x'])
    assert.throws(() => productionEnvironment({ PUBLIC_URL }), /HTTPS/);
  assert.throws(() => productionEnvironment({ BASE_PATH: '/laboratorio' }), /corresponder/);
  assert.throws(() => productionEnvironment({ COOKIE_SECURE: '0' }), /COOKIE_SECURE=1/);
});

test('Configuração mantém o destino explícito e não altera o ambiente de testes', () => {
  const env = { PUBLIC_URL: PUBLIC_LAB_URL, BASE_PATH: '/lab', COOKIE_SECURE: '1', ADMIN_PASSWORD: 'senha-ficticia' };
  const snapshot = { ...env };
  const settings = productionEnvironment(env);
  assert.deepEqual(env, snapshot);
  assert.equal(settings.ADMIN_PASSWORD, undefined);
  assert.equal(settings.BASE_PATH, '/lab');
});

test('Iniciador real de produção serve /lab, redireciona e emite cookies Secure no login e logout', async t => {
  const tempRoot = path.resolve(os.tmpdir());
  const directory = mkdtempSync(path.join(tempRoot, 'agenda-https-'));
  const reservation = http.createServer();
  reservation.listen(0, '127.0.0.1'); await once(reservation, 'listening');
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  const env = { ...process.env, HOST: '127.0.0.1', PORT: String(port), DB_PATH: path.join(directory, 'agenda.sqlite'), ADMIN_PASSWORD: 'TesteProducaoFicticio-2026!' };
  for (const key of ['PUBLIC_URL', 'BASE_PATH', 'COOKIE_SECURE']) delete env[key];
  const child = spawn(process.execPath, [fileURLToPath(new URL('../scripts/start-production.mjs', import.meta.url))], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', bytes => { output += bytes; });
  child.stderr.on('data', bytes => { output += bytes; });
  t.after(async () => {
    if (child.exitCode === null) { const ended = once(child, 'exit'); child.kill(); await ended; }
    const resolved = path.resolve(directory);
    if (path.dirname(resolved) !== tempRoot || !path.basename(resolved).startsWith('agenda-https-')) throw Error('Diretório temporário inesperado.');
    rmSync(resolved, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  const origin = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) throw Error(output);
    try { if ((await fetch(origin + '/lab/api/config', { signal: AbortSignal.timeout(500) })).status === 200) { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.ok(ready, 'Iniciador deve disponibilizar a agenda em /lab.');
  assert.match(output, /https:\/\/chat\.saomanuel\.sp\.gov\.br\/lab\//);
  const redirect = await fetch(origin + '/lab', { redirect: 'manual' });
  assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.get('location'), '/lab/');
  assert.equal((await fetch(origin + '/api/config')).status, 404);
  const config = await (await fetch(origin + '/lab/api/config')).json();
  assert.equal(config.bootstrap, true);
  const setup = await fetch(origin + '/lab/api/bootstrap', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': config.bootstrapToken }, body: JSON.stringify({ name: 'Gestão de teste', username: 'admin', password: env.ADMIN_PASSWORD, confirmPassword: env.ADMIN_PASSWORD }) });
  assert.equal(setup.status, 201);
  const login = await fetch(origin + '/lab/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: env.ADMIN_PASSWORD }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie');
  assert.match(cookie, /; Path=\/lab\//); assert.match(cookie, /; Secure/);
  const authCookie = cookie.split(';')[0];
  const me = await (await fetch(origin + '/lab/api/me', { headers: { Cookie: authCookie } })).json();
  const logout = await fetch(origin + '/lab/api/logout', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: authCookie, 'X-CSRF-Token': me.csrf }, body: '{}' });
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get('set-cookie'), /; Path=\/lab\//);
  assert.match(logout.headers.get('set-cookie'), /; Secure/);
});
