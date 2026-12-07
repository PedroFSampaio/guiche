import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { unzipSync, strFromU8 } from 'fflate';
import { emptyState, mutate, dayKey, type Member } from '../lib/queue.ts';
import { visibleQueue } from '../lib/visible-queue.ts';
import { historyRows, historyWorkbook } from '../lib/history-export.ts';
import { lastDisplayedAnnouncement } from '../lib/displayed-announcement.ts';

const before = Date.parse('2026-11-20T02:59:58Z');
const after = Date.parse('2026-11-20T03:00:00Z');
const admin: Member = { email: 'a', name: 'Admin', role: 'admin', location: 'Guichê 1' };
const operator: Member = { email: 'o', name: 'Atendente', role: 'AC', location: 'Guichê 1' };
const reception: Member = { email: 'r', name: 'Recepção', role: 'reception', location: '' };
const tv: Member = { email: 't', name: 'TV', role: 'tv', location: '' };

function previousDay() {
    const state = emptyState();
    state.members = [admin, operator, reception, tv];
    mutate(state, reception, { action: 'create', name: 'Paciente Pendente', service: 'AC' }, before);
    mutate(state, operator, { action: 'call' }, before);
    mutate(state, tv, { action: 'claimAnnouncement', lease: 'tv-test' }, before);
    mutate(state, reception, { action: 'create', name: 'Paciente Aguardando', service: 'AC' }, before);
    return state;
}

test('listas do novo dia ficam vazias à meia-noite de São Paulo sem excluir os pacientes', () => {
    const state = previousDay();
    const snapshot = JSON.stringify(state);
    assert.equal(dayKey(before), '2026-11-19');
    assert.equal(dayKey(after), '2026-11-20');
    for (const actor of [admin, operator, reception, tv]) {
        assert.ok(visibleQueue(state, actor, null, before).patients.length > 0);
        const today = visibleQueue(state, actor, null, after);
        assert.equal(today.patients.length, 0);
        assert.equal(today.announcements.length, 0);
    }
    assert.equal(JSON.stringify(state), snapshot);
    assert.equal(visibleQueue(state, operator, '2026-11-19', after).patients.length, 2);
    const rows = historyRows(state, admin, '2026-11-19');
    assert.equal(rows.length, 2);
    const zip = unzipSync(historyWorkbook(state, admin, '2026-11-19'));
    const sheet = strFromU8(zip['xl/worksheets/sheet1.xml']);
    assert.ok(sheet.includes('Paciente Pendente'));
    assert.ok(sheet.includes('Paciente Aguardando'));
});

test('numeração reinicia em 001 e pendência e anúncio anteriores não bloqueiam o novo dia', () => {
    const state = previousDay();
    const oldPatient = JSON.stringify(state.patients[0]);
    const oldAnnouncement = JSON.stringify(state.announcements[0]);
    assert.equal(lastDisplayedAnnouncement(state.announcements, state.announcements[0], dayKey(after)), null);
    for (const service of ['AC', 'RM', 'ED'] as const) {
        assert.equal(mutate(state, reception, { action: 'create', name: 'Paciente Novo', service }, after)?.code, service + '-001');
    }
    assert.doesNotThrow(() => mutate(state, operator, { action: 'call' }, after));
    const announcement = mutate(state, tv, { action: 'claimAnnouncement', lease: 'new-tv' }, after);
    assert.ok(announcement && 'day' in announcement);
    assert.equal(announcement.day, dayKey(after));
    assert.equal(JSON.stringify(state.patients[0]), oldPatient);
    assert.equal(JSON.stringify(state.announcements[0]), oldAnnouncement);
});

test('histórico e Excel dentro das 24 horas continuam disponíveis depois de reiniciar', () => {
    const recent = Date.now() - 60000, recentDay = dayKey(recent);
    const folder = mkdtempSync(path.join(tmpdir(), 'guiche-update-persistence-'));
    const localEnv = new URL('../lib/local-env.ts', import.meta.url).href;
    const auth = new URL('../lib/local-auth.ts', import.meta.url).href;
    const queue = new URL('../lib/queue.ts', import.meta.url).href;
    const history = new URL('../lib/history-export.ts', import.meta.url).href;
    const common = `import assert from 'node:assert/strict';
        import { sqlite } from ${JSON.stringify(localEnv)};
        import { emptyState, mutate } from ${JSON.stringify(queue)};
        import { historyRows, historyWorkbook } from ${JSON.stringify(history)};
        const admin = ${JSON.stringify(admin)};`;
    const write = common + `
        const state = emptyState(); state.members = [admin];
        mutate(state, admin, {action:'create', name:'Paciente Preservado', service:'AC'}, ${recent});
        sqlite.prepare('INSERT INTO unit_state(id,data) VALUES (?,?)').run('unit', JSON.stringify({members:state.members,counters:state.counters}));
        sqlite.prepare('INSERT INTO unit_state(id,data) VALUES (?,?)').run('p:'+state.patients[0].id, JSON.stringify(state.patients[0]));
        sqlite.close();`;
    const restart = common + `
        const { ensureDefaultAdmin } = await import(${JSON.stringify(auth)});
        ensureDefaultAdmin();
        const root = JSON.parse(sqlite.prepare("SELECT data FROM unit_state WHERE id='unit'").get().data);
        const state = {...root, announcements:[], patients:sqlite.prepare("SELECT data FROM unit_state WHERE id LIKE 'p:%'").all().map(row=>JSON.parse(row.data))};
        assert.equal(historyRows(state,admin,${JSON.stringify(recentDay)})[0][2],'Paciente Preservado');
        assert.ok(historyWorkbook(state,admin,${JSON.stringify(recentDay)}).length>0);
        sqlite.close();`;
    for (const script of [write, restart]) {
        const result = spawnSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', script], {
            encoding: 'utf8', env: { ...process.env, GUICHE_BUILD: '0', GUICHE_DATA_DIR: folder, GUICHE_ADMIN_USER: 'update-admin', GUICHE_ADMIN_PASSWORD: 'test-password-123' },
        });
        assert.equal(result.status, 0, result.stderr || result.error?.message);
    }
});
