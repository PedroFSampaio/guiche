import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sqlite } from '../lib/local-env.ts';
import { mutateQueue, queueSnapshot, clearQueueCaches } from '../lib/queue-store.ts';
import { emptyState, mutate, dayKey, type Member, type Service, type Announcement } from '../lib/queue.ts';
import { visibleQueue } from '../lib/visible-queue.ts';

const reception: Member = { email: 'r', name: 'Recepção', role: 'reception', location: '' };
const ac: Member = { email: 'ac', name: 'Alto Custo', role: 'AC', location: 'Sala AC' };
const rm: Member = { email: 'rm', name: 'Controlado', role: 'RM', location: 'Sala RM' };
const tv: Member = { email: 'tv', name: 'TV', role: 'tv', location: '' };
const base = Date.parse(dayKey() + 'T08:00:00-03:00');
const minute = 60000;

test('encerrar e encaminhar ordena pela chegada original e mantém movimentação, prioridade e mesma pessoa', () => {
    const s = emptyState(); s.members = [reception, ac, rm, tv];
    const create = (name: string, service: Service, at: number, next: Service[] = [], priority = false) => {
        const result = mutate(s, reception, { action: 'create', name, service, next, priority }, at) as { id: string };
        return s.patients.find(p => p.id === result.id)!;
    };
    const earlier = create('Chegou antes', 'AC', base - minute);
    const forwarded = create('Paciente encaminhado', 'RM', base, ['AC', 'ED']);
    const later = create('Chegou depois', 'AC', base + 10 * minute);
    const priority = create('Atendimento prioritário', 'AC', base + 20 * minute, [], true);
    const call = mutate(s, rm, { action: 'call' }, base + 21 * minute) as { id: string };
    assert.equal(call.id, forwarded.id);
    mutate(s, tv, { action: 'claimAnnouncement', lease: 'television' }, base + 21 * minute + 1);
    mutate(s, rm, { action: 'start', id: forwarded.id }, base + 22 * minute);
    const finishedAt = base + 30 * minute;
    mutate(s, rm, { action: 'finish', id: forwarded.id }, finishedAt);

    assert.equal(forwarded.queued, base);
    assert.equal(forwarded.created, base);
    assert.equal(forwarded.service, 'AC');
    assert.equal(forwarded.status, 'waiting');
    assert.equal(forwarded.priority, false);
    assert.deepEqual(forwarded.next, ['ED']);
    assert.equal(forwarded.code, 'AC-004'); // The new code need not be the next one called.
    assert.equal(forwarded.owner, undefined);
    assert.equal(forwarded.called, undefined);
    assert.equal(forwarded.started, undefined);
    assert.equal(s.patients.length, 4);
    assert.ok(forwarded.events.some(e => e.at === finishedAt && e.text.startsWith('Transferido de')));
    const expected = [priority, earlier, forwarded, later].map(p => p.id);
    assert.deepEqual(visibleQueue(s, tv, null, finishedAt).patients.map(p => p.id), expected);
    for (const id of expected) {
        const result = mutate(s, ac, { action: 'call', acknowledge: true }, finishedAt + 1000) as { id: string };
        assert.equal(result.id, id);
    }
});

test('consulta SQL, TV e prioridade concordam; encaminhamento não interrompe chamada existente', () => {
    clearQueueCaches(); sqlite.exec('DELETE FROM unit_state');
    sqlite.prepare('INSERT INTO unit_state(id,data) VALUES (?,?)').run('unit', JSON.stringify({ members: [reception, ac, rm, tv], counters: {} }));
    const create = (name: string, service: Service, at: number, next: Service[] = [], priority = false) =>
        (mutateQueue(reception, { action: 'create', name, service, next, priority }, at) as { id: string }).id;
    const forwarded = create('Encaminhado prioritário', 'RM', base, ['AC', 'ED'], true);
    const serving = create('Já chamado no Alto Custo', 'AC', base + minute);
    assert.equal((mutateQueue(ac, { action: 'call' }, base + 2 * minute) as { id: string }).id, serving);
    const firstAnnouncement = mutateQueue(tv, { action: 'claimAnnouncement', lease: 'tv' }, base + 2 * minute + 1) as Announcement;
    mutateQueue(tv, { action: 'finishAnnouncement', id: firstAnnouncement.id, lease: 'tv' }, base + 3 * minute);
    const earlierPriority = create('Prioritário chegou antes', 'AC', base - minute, [], true);
    const laterPriority = create('Prioritário chegou depois', 'AC', base + 5 * minute, [], true);
    const normal = create('Normal chegou antes', 'AC', base - 2 * minute);

    assert.equal((mutateQueue(rm, { action: 'call' }, base + 6 * minute) as { id: string }).id, forwarded);
    const a = mutateQueue(tv, { action: 'claimAnnouncement', lease: 'tv' }, base + 6 * minute + 1) as Announcement;
    mutateQueue(tv, { action: 'finishAnnouncement', id: a.id, lease: 'tv' }, base + 7 * minute);
    mutateQueue(rm, { action: 'start', id: forwarded }, base + 8 * minute);
    const at = base + 30 * minute;
    mutateQueue(rm, { action: 'finish', id: forwarded }, at);

    const expected = [earlierPriority, forwarded, laterPriority, normal];
    const snapshot = queueSnapshot(ac, null, at);
    const pending = snapshot.data.patients.find(p => p.id === serving)!;
    assert.equal(pending.status, 'calling');
    assert.equal((pending as { owner?: string }).owner, ac.email);
    assert.equal(snapshot.data.patients.find(p => p.id === forwarded)!.service, 'AC');
    assert.deepEqual(queueSnapshot(tv, null, at).data.patients.map(p => p.id), expected);
    const version = sqlite.prepare("SELECT version FROM unit_state WHERE id='unit'").get()!.version;
    assert.throws(() => mutateQueue(ac, { action: 'call' }, at + 1), /pendente/);
    assert.equal(sqlite.prepare("SELECT version FROM unit_state WHERE id='unit'").get()!.version, version);
    for (const id of expected) assert.equal((mutateQueue(ac, { action: 'call', acknowledge: true }, at + 1000) as { id: string }).id, id);
});

test('segunda atividade e transferências manuais mantêm chegada original sem duplicar registro', () => {
    const s = emptyState(); s.members = [reception, ac, rm, tv];
    mutate(s, reception, { action: 'create', name: 'Duas etapas', service: 'RM', next: ['AC', 'ED'] }, base);
    const p = s.patients[0];
    const ed: Member = { ...ac, email: 'ed', role: 'ED', location: 'Sala ED' };
    for (const [index, actor] of [rm, ac, ed].entries()) {
        const at = base + (index + 1) * 10 * minute;
        mutate(s, actor, { action: 'call' }, at);
        const a = mutate(s, tv, { action: 'claimAnnouncement', lease: 'tv' }, at + 1) as Announcement;
        mutate(s, tv, { action: 'finishAnnouncement', id: a.id, lease: 'tv' }, at + 8000);
        mutate(s, actor, { action: 'start', id: p.id }, at + 9000);
        mutate(s, actor, { action: 'finish', id: p.id }, at + minute);
        assert.equal(p.created, base); assert.equal(p.queued, base);
    }
    assert.equal(p.status, 'done'); assert.equal(s.patients.length, 1);
    mutate(s, reception, { action: 'create', name: 'Transferido manualmente', service: 'RM' }, base + minute);
    const manual = s.patients[1];
    mutate(s, reception, { action: 'transfer', id: manual.id, service: 'AC' }, base + 40 * minute);
    assert.equal(manual.queued, manual.created);
    mutate(s, reception, { action: 'transfer', id: manual.id, service: 'ED' }, base + 50 * minute);
    assert.equal(manual.queued, base + minute); assert.equal(s.patients.length, 2);
});
