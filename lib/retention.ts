import type { DatabaseSync } from 'node:sqlite';

export const RETENTION_MS = 24 * 60 * 60 * 1000;
const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });

// Run once at startup, then use indexed expiry checks; never scan JSON history on every poll.
export function initializeRetention(db: DatabaseSync, now = Date.now()) {
    db.exec('BEGIN IMMEDIATE');
    try {
        const root = db.prepare("SELECT data FROM unit_state WHERE id='unit'").get();
        if (root) {
            const meta = JSON.parse(String(root.data));
            if (meta.patients || meta.announcements) {
                const insert = db.prepare('INSERT OR IGNORE INTO unit_state(id,data) VALUES (?,?)');
                for (const p of meta.patients ?? []) insert.run('p:' + p.id, JSON.stringify(p));
                for (const a of meta.announcements ?? []) insert.run('a:' + a.id, JSON.stringify(a));
                delete meta.patients; delete meta.announcements;
                db.prepare("UPDATE unit_state SET data=?,version=version+1 WHERE id='unit'").run(JSON.stringify(meta));
            }
        }
        db.exec(`
          CREATE INDEX IF NOT EXISTS queue_patient_expiry ON unit_state(json_extract(data,'$.created')) WHERE id GLOB 'p:*';
          CREATE INDEX IF NOT EXISTS queue_patient_day ON unit_state(json_extract(data,'$.day'),json_extract(data,'$.service'),json_extract(data,'$.created')) WHERE id GLOB 'p:*';
          CREATE INDEX IF NOT EXISTS queue_patient_waiting ON unit_state(json_extract(data,'$.day'),json_extract(data,'$.service'),COALESCE(json_extract(data,'$.priority'),0) DESC,json_extract(data,'$.queued'),json_extract(data,'$.created'),id) WHERE id GLOB 'p:*' AND json_extract(data,'$.status')='waiting';
          CREATE INDEX IF NOT EXISTS queue_patient_pending ON unit_state(json_extract(data,'$.day'),json_extract(data,'$.owner')) WHERE id GLOB 'p:*' AND json_extract(data,'$.status') IN ('calling','serving');
          CREATE INDEX IF NOT EXISTS queue_patient_receipt ON unit_state(json_extract(data,'$.kioskReceipt.memberId'),json_extract(data,'$.kioskReceipt.requestId')) WHERE id GLOB 'p:*';
          CREATE INDEX IF NOT EXISTS queue_announcement_expiry ON unit_state(json_extract(data,'$.created')) WHERE id GLOB 'a:*';
          CREATE INDEX IF NOT EXISTS queue_announcement_day ON unit_state(json_extract(data,'$.day'),json_extract(data,'$.created')) WHERE id GLOB 'a:*';
          CREATE INDEX IF NOT EXISTS queue_announcement_pending ON unit_state(json_extract(data,'$.day'),json_extract(data,'$.created')) WHERE id GLOB 'a:*' AND COALESCE(json_extract(data,'$.ended'),0)=0;
          CREATE INDEX IF NOT EXISTS queue_announcement_patient ON unit_state(json_extract(data,'$.patientId')) WHERE id GLOB 'a:*';
        `);
        db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    return pruneExpired(db, now);
}

export function pruneExpired(db: DatabaseSync, now = Date.now()) {
    const cutoff = now - RETENTION_MS;
    const hasChat = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='chat_messages'").get();
    // A cheap index probe avoids reserving a writer when there is nothing to delete.
    const patients = !!db.prepare("SELECT 1 FROM unit_state WHERE id GLOB 'p:*' AND json_extract(data,'$.created')<=? LIMIT 1").get(cutoff);
    const announcements = !!db.prepare("SELECT 1 FROM unit_state WHERE id GLOB 'a:*' AND json_extract(data,'$.created')<=? LIMIT 1").get(cutoff);
    const messages = hasChat && !!db.prepare('SELECT 1 FROM chat_messages WHERE created<=? LIMIT 1').get(cutoff);
    const root = db.prepare("SELECT data FROM unit_state WHERE id='unit'").get();
    const meta = root ? JSON.parse(String(root.data)) : null;
    const oldestDay = dayFormat.format(cutoff);
    const counters = Object.fromEntries(Object.entries(meta?.counters ?? {}).filter(([key]) => key.slice(0, 10) >= oldestDay));
    const countersChanged = JSON.stringify(counters) !== JSON.stringify(meta?.counters ?? {});
    if (!patients && !announcements && !messages && !countersChanged) return { patients: 0, announcements: 0, messages: 0 };
    db.exec('BEGIN IMMEDIATE');
    try {
        const linked = db.prepare("DELETE FROM unit_state WHERE id GLOB 'a:*' AND json_extract(data,'$.patientId') IN (SELECT substr(id,3) FROM unit_state WHERE id GLOB 'p:*' AND json_extract(data,'$.created')<=?)").run(cutoff);
        const a = db.prepare("DELETE FROM unit_state WHERE id GLOB 'a:*' AND json_extract(data,'$.created')<=?").run(cutoff);
        const p = db.prepare("DELETE FROM unit_state WHERE id GLOB 'p:*' AND json_extract(data,'$.created')<=?").run(cutoff);
        const m = hasChat ? db.prepare('DELETE FROM chat_messages WHERE created<=?').run(cutoff) : { changes: 0 };
        // Re-read under the lock so a concurrent process cannot lose a counter/member update.
        const current = db.prepare("SELECT data FROM unit_state WHERE id='unit'").get();
        if (current && (p.changes || a.changes || linked.changes || countersChanged)) {
            const latest = JSON.parse(String(current.data));
            latest.counters = Object.fromEntries(Object.entries(latest.counters ?? {}).filter(([key]) => key.slice(0, 10) >= oldestDay));
            db.prepare("UPDATE unit_state SET data=?,version=version+1 WHERE id='unit'").run(JSON.stringify(latest));
        }
        db.exec('COMMIT');
        return { patients: Number(p.changes), announcements: Number(a.changes) + Number(linked.changes), messages: Number(m.changes) };
    } catch (error) { db.exec('ROLLBACK'); throw error; }
}
