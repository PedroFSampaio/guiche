import { DatabaseSync, backup } from 'node:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const source = path.resolve(process.argv[2] || process.env.DB_PATH || 'data/agenda.sqlite');
const destination = path.resolve(process.argv[3] || `backups/agenda-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`);
if (!existsSync(source)) throw Error('Banco de origem não encontrado. Informe o caminho correto.');
if (existsSync(destination)) throw Error('Destino já existe. Escolha outro arquivo; backups não são sobrescritos.');
mkdirSync(path.dirname(destination), { recursive: true });
const db = new DatabaseSync(source, { readOnly: true });
try {
  await backup(db, destination);
  const copy = new DatabaseSync(destination, { readOnly: true });
  try {
    if (copy.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw Error('Falha na integridade do backup.');
  } finally { copy.close(); }
  console.log(`Backup verificado: ${destination}`);
} finally { db.close(); }