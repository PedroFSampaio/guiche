import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { initializeRetention, pruneExpired, RETENTION_MS } from '../lib/retention.ts';

test('retenção remove somente registros vencidos, migra formato antigo e preserva acessos e numeração atual', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`CREATE TABLE unit_state(id TEXT PRIMARY KEY, version INTEGER NOT NULL DEFAULT 0,data TEXT NOT NULL);
        CREATE TABLE chat_messages(id INTEGER PRIMARY KEY AUTOINCREMENT, created INTEGER,body TEXT);
        CREATE INDEX chat_created ON chat_messages(created);`);
    const now = Date.parse('2026-12-07T15:00:00Z'), cutoff = now - RETENTION_MS;
    const members = [{ email: 'admin', role: 'admin', name: 'Equipe' }];
    db.prepare('INSERT INTO unit_state(id,data) VALUES (?,?)').run('unit', JSON.stringify({ members, counters: { '2026-12-07AC': 42, '2026-12-06AC': 14, '2026-12-05AC': 20 }, patients: [{ id: 'old', created: cutoff, day: '2026-12-06' }, { id: 'keep', created: cutoff + 1, day: '2026-12-06' }], announcements: [] }));
    db.prepare('INSERT INTO unit_state(id,data) VALUES (?,?)').run('a:old', JSON.stringify({ patientId: 'old', created: now }));
    db.prepare('INSERT INTO unit_state(id,data) VALUES (?,?)').run('a:expired', JSON.stringify({ patientId: 'keep', created: cutoff }));
    db.prepare('INSERT INTO chat_messages(created,body) VALUES (?,?)').run(cutoff, 'Venceu');
    db.prepare('INSERT INTO chat_messages(created,body) VALUES (?,?)').run(cutoff + 1, 'Permanece');
    const result = initializeRetention(db, now);
    assert.deepEqual(result, { patients: 1, announcements: 2, messages: 1 });
    assert.deepEqual(db.prepare("SELECT id FROM unit_state WHERE id!='unit'").all().map(r => r.id), ['p:keep']);
    const meta = JSON.parse(String(db.prepare("SELECT data FROM unit_state WHERE id='unit'").get()!.data));
    assert.deepEqual(meta.members, members);
    assert.deepEqual(meta.counters, { '2026-12-07AC': 42, '2026-12-06AC': 14 });
    assert.equal(meta.patients, undefined);
    assert.equal(db.prepare('SELECT body FROM chat_messages').get()!.body, 'Permanece');
    const version = db.prepare("SELECT version FROM unit_state WHERE id='unit'").get()!.version;
    assert.deepEqual(pruneExpired(db, now), { patients: 0, announcements: 0, messages: 0 });
    assert.equal(db.prepare("SELECT version FROM unit_state WHERE id='unit'").get()!.version, version);
    assert.deepEqual(pruneExpired(db, now + 1), { patients: 1, announcements: 0, messages: 1 });
    db.close();
});

test('temporizador remove dados vencidos mesmo sem consultas ou telas abertas', async t => {
    const now = Date.parse('2026-12-07T15:00:00Z');
    t.mock.timers.enable({ apis: ['setInterval', 'Date'], now });
    const { sqlite } = await import('../lib/local-env.ts');
    sqlite.prepare('INSERT INTO unit_state(id,data) VALUES (?,?)').run('unit', JSON.stringify({ members: [], counters: {} }));
    sqlite.prepare('INSERT INTO unit_state(id,data) VALUES (?,?)').run('p:idle', JSON.stringify({ id: 'idle', day: '2026-12-06', created: now - RETENTION_MS + 5000 }));
    t.mock.timers.tick(59999);
    assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM unit_state WHERE id='p:idle'").get()!.n, 1);
    t.mock.timers.tick(1);
    assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM unit_state WHERE id='p:idle'").get()!.n, 0);
    sqlite.close();
});
