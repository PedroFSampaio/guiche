import { createHash } from 'node:crypto';
import { ExpiringCache } from './expiring-cache.ts';
import { sqlite } from './local-env.ts';
import { RETENTION_MS } from './retention.ts';
import { dayKey, mutate, type Member, type QueueAction, type State, type Patient, type Announcement } from './queue.ts';
import { visibleQueue } from './visible-queue.ts';
import { historyWorkbook } from './history-export.ts';

type Metadata = { members: Member[]; counters: Record<string, number>; [key: string]: unknown };
function metadata() {
    const row = sqlite.prepare("SELECT version,data FROM unit_state WHERE id='unit'").get();
    if (!row) throw Error('Não foi possível carregar a unidade.');
    return { version: Number(row.version), meta: JSON.parse(String(row.data)) as Metadata };
}
function member(meta: Metadata, actor: Pick<Member, 'email'>) {
    const me = meta.members.find(m => m.email === actor.email);
    if (!me) throw Error('Seu acesso não está autorizado.');
    return me;
}
function records(day: string, now: number, service?: string) {
    const cutoff = now - RETENTION_MS;
    const patients = sqlite.prepare(`SELECT id,data FROM unit_state WHERE id GLOB 'p:*' AND json_extract(data,'$.day')=?
        ${service ? "AND json_extract(data,'$.service')=?" : ''} AND json_extract(data,'$.created')>? ORDER BY json_extract(data,'$.created'),id`).all(day, ...(service ? [service] : []), cutoff);
    const announcements = sqlite.prepare(`SELECT a.id,a.data FROM unit_state a WHERE a.id GLOB 'a:*' AND json_extract(a.data,'$.day')=?
        AND json_extract(a.data,'$.created')>? ${service ? "AND json_extract(a.data,'$.service')=?" : ''}
        AND EXISTS(SELECT 1 FROM unit_state p WHERE p.id='p:'||json_extract(a.data,'$.patientId') AND json_extract(p.data,'$.created')>?)
        ORDER BY json_extract(a.data,'$.created'),a.id`).all(day, cutoff, ...(service ? [service] : []), cutoff);
    return { patients, announcements };
}
function stateFor(meta: Metadata, rows: ReturnType<typeof records>): State {
    return { members: meta.members, counters: meta.counters ?? {}, patients: rows.patients.map(r => JSON.parse(String(r.data)) as Patient), announcements: rows.announcements.map(r => JSON.parse(String(r.data)) as Announcement) };
}
function mutationRecords(me: Member, body: QueueAction, now: number): ReturnType<typeof records> {
    const day = dayKey(now), cutoff = now - RETENTION_MS;
    if (body.action === 'create' || body.action === 'kioskCheckIn') return { patients: [], announcements: [] };
    if (body.action === 'finishAnnouncement') {
        const a = sqlite.prepare(`SELECT a.id,a.data FROM unit_state a WHERE a.id=? AND json_extract(a.data,'$.day')=?
            AND json_extract(a.data,'$.created')>? AND EXISTS(SELECT 1 FROM unit_state p WHERE p.id='p:'||json_extract(a.data,'$.patientId') AND json_extract(p.data,'$.created')>?)`).get('a:' + body.id, day, cutoff, cutoff);
        return { patients: [], announcements: a ? [a] : [] };
    }
    if (body.action === 'claimAnnouncement') {
        const announcements = sqlite.prepare(`SELECT a.id,a.data FROM unit_state a WHERE a.id GLOB 'a:*'
            AND json_extract(a.data,'$.day')=? AND json_extract(a.data,'$.created')>? AND COALESCE(json_extract(a.data,'$.ended'),0)=0
            AND EXISTS(SELECT 1 FROM unit_state p WHERE p.id='p:'||json_extract(a.data,'$.patientId') AND json_extract(p.data,'$.created')>?)
            ORDER BY json_extract(a.data,'$.created'),a.id`).all(day, cutoff, cutoff);
        const ids = new Set(announcements.map(a => 'p:' + (JSON.parse(String(a.data)) as Announcement).patientId));
        const patients = [...ids].map(id => sqlite.prepare('SELECT id,data FROM unit_state WHERE id=?').get(id)!).filter(Boolean);
        return { patients, announcements };
    }
    let patients: ReturnType<typeof records>['patients'];
    if (body.action === 'call') {
        const service = me.role === 'admin' ? body.service ?? '' : me.role;
        const first = sqlite.prepare(`SELECT id,data FROM unit_state WHERE id GLOB 'p:*' AND json_extract(data,'$.day')=?
            AND json_extract(data,'$.service')=? AND json_extract(data,'$.status')='waiting' AND json_extract(data,'$.created')>?
            ORDER BY COALESCE(json_extract(data,'$.priority'),0) DESC,json_extract(data,'$.queued'),json_extract(data,'$.created'),id LIMIT 1`).get(day, service, cutoff);
        patients = sqlite.prepare(`SELECT id,data FROM unit_state WHERE id GLOB 'p:*' AND json_extract(data,'$.day')=?
            AND json_extract(data,'$.owner')=? AND json_extract(data,'$.status') IN ('calling','serving') AND json_extract(data,'$.created')>?
            ORDER BY json_extract(data,'$.created'),id`).all(day, me.email, cutoff);
        if (first) patients.push(first);
    } else {
        const patient = sqlite.prepare(`SELECT id,data FROM unit_state WHERE id=? AND json_extract(data,'$.day')=? AND json_extract(data,'$.created')>?`).get('p:' + body.id, day, cutoff);
        patients = patient ? [patient] : [];
    }
    const ids = patients.map(p => String(p.id).slice(2));
    const announcements: ReturnType<typeof records>['announcements'] = [];
    for (let offset = 0; offset < ids.length; offset += 400) {
        const batch = ids.slice(offset, offset + 400);
        announcements.push(...sqlite.prepare(`SELECT id,data FROM unit_state WHERE id GLOB 'a:*' AND json_extract(data,'$.day')=?
            AND json_extract(data,'$.created')>? AND json_extract(data,'$.patientId') IN (${batch.map(() => '?').join(',')})`).all(day, cutoff, ...batch));
    }
    announcements.sort((a, b) => (JSON.parse(String(a.data)) as Announcement).created - (JSON.parse(String(b.data)) as Announcement).created || (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0));
    return { patients, announcements };
}
type Snapshot = ReturnType<typeof visibleQueue>;
type SharedSnapshot = Omit<Snapshot, 'me'>;
const snapshots = new ExpiringCache<SharedSnapshot>(64, 32 * 1024 * 1024);
const validations = new ExpiringCache<{ until: number; boundary: number | null }>(128, 128);
let cachedVersion: number | undefined;
const cacheTimer = setInterval(() => { snapshots.purge(); validations.purge(); }, 15000);
cacheTimer.unref();
export function clearQueueCaches() { snapshots.clear(); validations.clear(); cachedVersion = undefined; }
export function queueCacheStats(now = Date.now()) { return { payloads: snapshots.stats(now), validations: validations.stats(now) }; }

export function queueResponse(actor: Pick<Member, 'email'>, requestedDay: string | null, ifNoneMatch: string | null = null, now = Date.now()) {
    sqlite.exec('BEGIN');
    try {
        const { version, meta } = metadata(), me = member(meta, actor);
        if (me.role === 'kiosk') throw Error('Acesso restrito à emissão de senhas.');
        const today = dayKey(now), day = requestedDay || today;
        if (!['admin', 'AC', 'RM', 'ED'].includes(me.role) && requestedDay && requestedDay !== today)
            throw Error('Histórico não disponível para este perfil.');
        if (cachedVersion !== version) { snapshots.clear(); validations.clear(); cachedVersion = version; }
        const service = ['admin', 'reception', 'tv'].includes(me.role) ? undefined : me.role;
        // Permissions are resolved above on every request. Share only data for the same role/day.
        const key = JSON.stringify([me.role, day, today]), cutoff = now - RETENTION_MS;
        let validation = validations.get(key, now);
        if (!validation) {
            const expiry = sqlite.prepare(`SELECT MIN(created) created FROM (
                SELECT MIN(json_extract(data,'$.created')) created FROM unit_state WHERE id GLOB 'p:*' AND json_extract(data,'$.created')>?
                UNION ALL SELECT MIN(json_extract(data,'$.created')) FROM unit_state WHERE id GLOB 'a:*' AND json_extract(data,'$.created')>?)`).get(cutoff, cutoff);
            const boundary = expiry?.created == null ? null : Number(expiry.created) + RETENTION_MS;
            validation = { until: Math.min(now + 60000, boundary ?? Infinity), boundary };
            validations.set(key, validation, validation.until, 1, now);
        }
        const etag = '"' + createHash('sha256').update(JSON.stringify([key, version, me.email, validation.boundary])).digest('base64url') + '"';
        // Revalidation stays cheap even when a large response exceeds the payload budget.
        if (ifNoneMatch?.split(',').map(s => s.trim()).includes(etag)) {
            sqlite.exec('COMMIT'); return { etag, data: null, until: validation.until };
        }
        let shared = snapshots.get(key, now);
        if (!shared) {
            const visible = visibleQueue(stateFor(meta, records(day, now, service)), me, requestedDay, now);
            if (me.role === 'admin' || ['AC', 'RM', 'ED'].includes(me.role))
                visible.dates = sqlite.prepare(`SELECT DISTINCT json_extract(data,'$.day') day FROM unit_state WHERE id GLOB 'p:*'
                    ${service ? "AND json_extract(data,'$.service')=?" : ''} AND json_extract(data,'$.created')>? ORDER BY day DESC`).all(...(service ? [service] : []), cutoff).map(r => String(r.day));
            const { me: _me, ...payload } = visible; void _me;
            shared = payload;
            // Conservative estimate of object/string storage; oversized payloads are not retained.
            const weight = Buffer.byteLength(JSON.stringify(payload), 'utf8') * 3;
            snapshots.set(key, payload, validation.until, weight, now);
        }
        const result = { etag, until: validation.until, data: { ...shared, me } };
        sqlite.exec('COMMIT'); return result;
    } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
}
export function queueSnapshot(actor: Pick<Member, 'email'>, requestedDay: string | null, now = Date.now()) {
    const result = queueResponse(actor, requestedDay, null, now);
    return { ...result, data: result.data! };
}
export function exportQueue(actor: Pick<Member, 'email'>, day: string, now = Date.now()) {
    sqlite.exec('BEGIN');
    try {
        const { meta } = metadata(), me = member(meta, actor);
        const service = me.role === 'admin' ? undefined : me.role;
        const bytes = historyWorkbook(stateFor(meta, records(day, now, service)), me, day);
        sqlite.exec('COMMIT');
        return bytes;
    } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
}

export function mutateQueue(actor: Pick<Member, 'email'>, body: QueueAction, now = Date.now()) {
    const day = dayKey(now), cutoff = now - RETENTION_MS;
    if (body.action === 'claimAnnouncement' && !sqlite.prepare(`SELECT 1 FROM unit_state WHERE id GLOB 'a:*'
        AND json_extract(data,'$.day')=? AND json_extract(data,'$.created')>? AND COALESCE(json_extract(data,'$.ended'),0)=0 LIMIT 1`).get(day, cutoff)) {
        const { meta } = metadata(), me = member(meta, actor);
        return mutate({ members: meta.members, counters: {}, patients: [], announcements: [] }, me, body, now);
    }
    // No await: the entire mutation is atomic, including competing processes/TVs.
    sqlite.exec('BEGIN IMMEDIATE');
    try {
        const { meta } = metadata(), me = member(meta, actor);
        const rows = mutationRecords(me, body, now), state = stateFor(meta, rows);
        if (body.action === 'kioskCheckIn' && body.requestId) {
            const receipt = sqlite.prepare(`SELECT data FROM unit_state WHERE id GLOB 'p:*' AND json_extract(data,'$.created')>?
                AND json_extract(data,'$.kioskReceipt.memberId')=? AND json_extract(data,'$.kioskReceipt.requestId')=? LIMIT 1`).get(cutoff, me.email, body.requestId);
            if (receipt) {
                if (me.role !== 'kiosk') throw Error('Acesso exclusivo do tablet.');
                sqlite.exec('COMMIT');
                return { code: (JSON.parse(String(receipt.data)) as Patient).kioskReceipt!.code };
            }
        }
        const beforeCounters = JSON.stringify(state.counters);
        const previous = new Map([...rows.patients, ...rows.announcements].map(r => [String(r.id), String(r.data)]));
        const result = mutate(state, me, body, now);
        const write = sqlite.prepare('INSERT INTO unit_state(id,version,data) VALUES (?,0,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,version=unit_state.version+1');
        let changed = false;
        for (const [prefix, values] of [['p:', state.patients], ['a:', state.announcements]] as const)
            for (const value of values) {
                const id = prefix + value.id, data = JSON.stringify(value);
                if (previous.get(id) !== data) { write.run(id, data); changed = true; }
            }
        if (changed || JSON.stringify(state.counters) !== beforeCounters)
            sqlite.prepare("UPDATE unit_state SET data=?,version=version+1 WHERE id='unit'").run(JSON.stringify({ ...meta, counters: state.counters }));
        sqlite.exec('COMMIT');
        return result;
    } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
}
