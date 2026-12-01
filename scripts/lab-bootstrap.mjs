import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';

export function prepareLabAdministrator({ dbPath, dataDir, username = 'admin', password }) {
  if (existsSync(dbPath)) {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='users'").get()
          && db.prepare('SELECT 1 FROM users LIMIT 1').get()) return { initialized: true };
    } finally { db.close(); }
  }
  username = String(username).trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,80}$/.test(username)) throw Error('LAB_ADMIN_USER inválido.');
  if (password) {
    if (password.length < 8 || password.length > 200 || password !== password.trim()) throw Error('LAB_ADMIN_PASSWORD deve ter entre 8 e 200 caracteres, sem espaços nas extremidades.');
    return { username, password, generated: false };
  }
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const credentialFile = path.join(dataDir, 'initial-admin.json');
  if (!existsSync(credentialFile)) {
    const credentials = { username, password: randomBytes(24).toString('base64url') };
    try { writeFileSync(credentialFile, JSON.stringify(credentials, null, 2) + '\n', { flag: 'wx', mode: 0o600 }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  const credentials = JSON.parse(readFileSync(credentialFile, 'utf8'));
  if (!/^[a-z0-9._-]{3,80}$/.test(credentials.username) || typeof credentials.password !== 'string' || credentials.password.length < 8)
    throw Error('Arquivo do acesso inicial do laboratório inválido.');
  return { username: credentials.username, password: credentials.password, generated: true, credentialFile };
}
