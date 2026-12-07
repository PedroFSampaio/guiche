import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { initializeRetention, pruneExpired } from './retention.ts';
const folder = path.resolve(process.env.GUICHE_DATA_DIR || '.local-data');
mkdirSync(folder, { recursive: true });
const databasePath = process.env.GUICHE_BUILD === '1' ? ':memory:' : path.join(folder, 'guiche.sqlite');
const databases = globalThis as typeof globalThis & {
    guicheDatabases?: Map<string, DatabaseSync>;
};
databases.guicheDatabases ??= new Map();
let connection = databases.guicheDatabases.get(databasePath);
if (!connection) {
    connection = new DatabaseSync(databasePath);
    connection.exec('PRAGMA busy_timeout=10000');
    connection.exec('PRAGMA journal_mode=WAL');
    databases.guicheDatabases.set(databasePath, connection);
}
export const sqlite = connection;
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS unit_state (
    id TEXT PRIMARY KEY NOT NULL, version INTEGER DEFAULT 0 NOT NULL, data TEXT NOT NULL
  );`);
// A build uses an in-memory DB. Production cleans on startup and while idle too.
const maintenance = globalThis as typeof globalThis & { guicheMaintenance?: Set<string> };
maintenance.guicheMaintenance ??= new Set();
if (!maintenance.guicheMaintenance.has(databasePath)) {
    // Existing chat tables need their expiry index before the first cleanup.
    if (sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='chat_messages'").get())
        sqlite.exec('CREATE INDEX IF NOT EXISTS chat_created ON chat_messages(created)');
    initializeRetention(sqlite);
    if (process.env.GUICHE_BUILD !== '1' && process.env.GUICHE_RETENTION_MANAGED !== '1') {
        const connection = sqlite;
        const timer = setInterval(() => {
            try { pruneExpired(connection); }
            catch (error) { console.error('Falha na retenção do guichê:', error instanceof Error ? error.message : 'Erro inesperado'); }
        }, 60000);
        timer.unref();
    }
    maintenance.guicheMaintenance.add(databasePath);
}
class Statement {
    private sql: string;
    private values: SQLInputValue[];
    constructor(sql: string, values: SQLInputValue[] = []) { this.sql = sql; this.values = values; }
    bind(...values: SQLInputValue[]) { return new Statement(this.sql, values); }
    isRead() { return /^\s*(SELECT|EXPLAIN)\b/i.test(this.sql); }
    execute() {
        const statement = sqlite.prepare(this.sql);
        if (statement.columns().length) {
            return { results: statement.all(...this.values), success: true, meta: { changes: 0 } };
        }
        const result = statement.run(...this.values);
        return { results: [], success: true, meta: { changes: Number(result.changes) } };
    }
    async run() { return this.execute(); }
}
export const env = { DB: {
        prepare(sql: string) { return new Statement(sql); },
        async batch(statements: Statement[]) {
            sqlite.exec(statements.every(statement => statement.isRead()) ? 'BEGIN' : 'BEGIN IMMEDIATE');
            try {
                const result = statements.map(statement => statement.execute());
                sqlite.exec('COMMIT');
                return result;
            }
            catch (error) {
                sqlite.exec('ROLLBACK');
                throw error;
            }
        },
    } };
