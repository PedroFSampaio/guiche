import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
export function normalizeBasePath(value = '') {
  if (value === '' || value === '/') return '';
  if (typeof value !== 'string' || !/^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*\/?$/.test(value))
    throw new Error('BASE_PATH inválido. Use um caminho como /lab, sem domínio, consulta ou espaços.');
  return value.replace(/\/$/, '');
}
const hash = value => createHash('sha256').update(value).digest('hex');
const passwordHash = password => { const salt = randomBytes(16).toString('hex'); return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`; };
const passwordMatches = (password, stored) => { const [salt, key] = stored.split(':'); return timingSafeEqual(scryptSync(password, salt, 64), Buffer.from(key, 'hex')); };
const fail = (message, status = 400) => { const e = new Error(message); e.status = status; throw e; };
const str = (value, label, max = 200) => { if (typeof value !== 'string' || !value.trim() || value.trim().length > max) fail(`${label} inválido(a).`); return value.trim(); };
const integer = (value, label, min = 1, max = Number.MAX_SAFE_INTEGER) => { if (!Number.isSafeInteger(Number(value)) || Number(value) < min || Number(value) > max) fail(`${label} inválido(a).`); return Number(value); };
const ids = value => { if (!Array.isArray(value) || !value.length || value.length > 500) fail('Selecione pelo menos um item (máximo 500).'); return [...new Set(value.map(v => integer(v, 'Identificador')))]; };
const validDate = value => { if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) !== value) fail('Data inválida.'); return value; };
const addDays = (date, n) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const addMonths = (date, n) => {
  validDate(date);
  const source = new Date(`${date}T12:00:00Z`), day = source.getUTCDate();
  source.setUTCDate(1); source.setUTCMonth(source.getUTCMonth() + n);
  const lastDay = new Date(Date.UTC(source.getUTCFullYear(), source.getUTCMonth() + 1, 0)).getUTCDate();
  source.setUTCDate(Math.min(day, lastDay)); return source.toISOString().slice(0, 10);
};
export const reportRetention = date => {
  let earliest = addMonths(date, -6);
  while (addMonths(earliest, 6) <= date) earliest = addDays(earliest, 1);
  return { months: 6, earliest_date: earliest, reference_date: date, message: 'As relações diárias e os comprovantes de atendimento ficam disponíveis por 6 meses a partir da data agendada. Ao completar esse prazo, o histórico daquele atendimento é excluído automaticamente. O cadastro do paciente é preservado.' };
};
export const monday = date => { validDate(date); return addDays(date, -((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7)); };
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const timeMinutes = value => { if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) fail('Horário inválido.'); return Number(value.slice(0, 2)) * 60 + Number(value.slice(3)); };
const formatMinutes = n => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
export function validCpf(cpf) {
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1+$/.test(cpf)) return false;
  for (let size = 9; size <= 10; size++) { let sum = 0; for (let i = 0; i < size; i++) sum += Number(cpf[i]) * (size + 1 - i); const check = (sum * 10 % 11) % 10; if (check !== Number(cpf[size])) return false; }
  return true;
}

export function createApplication({ dbPath = path.join(root, 'data', 'agenda.sqlite'), demo = false, adminPassword = process.env.ADMIN_PASSWORD, adminUsername = 'admin', secureCookies = process.env.COOKIE_SECURE === '1', currentDate = today, basePath = '', recoverySecret = process.env.GUICHE_LAB_RECOVERY_SECRET || '' } = {}) {
  const mountPath = normalizeBasePath(basePath);
  const cookiePath = `${mountPath}/`;
  const sessionCookie = (token, maxAge) => `agenda_session=${token}; HttpOnly; SameSite=Strict; Path=${cookiePath}; Max-Age=${maxAge}${secureCookies ? '; Secure' : ''}`;
  const businessDate = () => validDate(currentDate());
  if (dbPath !== ':memory:') mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS orgs(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, type TEXT NOT NULL CHECK(type IN ('lab','ubs')), address TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, username TEXT NOT NULL UNIQUE, password TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('admin','ubs','lab')), org_id INTEGER REFERENCES orgs(id), active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), csrf TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS exams(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, instructions TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS lab_exams(lab_id INTEGER REFERENCES orgs(id), exam_id INTEGER REFERENCES exams(id), PRIMARY KEY(lab_id,exam_id));
    CREATE TABLE IF NOT EXISTS templates(lab_id INTEGER PRIMARY KEY REFERENCES orgs(id), mode TEXT NOT NULL CHECK(mode IN ('arrival','timed')), capacity INTEGER NOT NULL CHECK(capacity>0), start TEXT NOT NULL, end TEXT NOT NULL, interval INTEGER NOT NULL, per_slot INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS week_labs(week TEXT NOT NULL, lab_id INTEGER NOT NULL REFERENCES orgs(id), PRIMARY KEY(week,lab_id));
    CREATE TABLE IF NOT EXISTS agendas(id INTEGER PRIMARY KEY, lab_id INTEGER NOT NULL REFERENCES orgs(id), date TEXT NOT NULL, mode TEXT NOT NULL CHECK(mode IN ('arrival','timed')), start TEXT NOT NULL, end TEXT NOT NULL, closed INTEGER NOT NULL DEFAULT 0, UNIQUE(lab_id,date));
    CREATE TABLE IF NOT EXISTS slots(id INTEGER PRIMARY KEY, agenda_id INTEGER NOT NULL REFERENCES agendas(id) ON DELETE CASCADE, time TEXT NOT NULL, capacity INTEGER NOT NULL CHECK(capacity>0), UNIQUE(agenda_id,time));
    CREATE TABLE IF NOT EXISTS patients(id INTEGER PRIMARY KEY, name TEXT NOT NULL, cpf TEXT NOT NULL UNIQUE, birth TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', created_org INTEGER REFERENCES orgs(id));
    CREATE TABLE IF NOT EXISTS patient_units(patient_id INTEGER NOT NULL REFERENCES patients(id), ubs_id INTEGER NOT NULL REFERENCES orgs(id), PRIMARY KEY(patient_id,ubs_id));
    CREATE TABLE IF NOT EXISTS appointments(id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, patient_id INTEGER NOT NULL REFERENCES patients(id), ubs_id INTEGER NOT NULL REFERENCES orgs(id), slot_id INTEGER NOT NULL REFERENCES slots(id), status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','arrived','complete','partial','not_collected','absent','cancelled')), note TEXT NOT NULL DEFAULT '', arrived_at TEXT, collection_at TEXT, created_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS appointment_exams(appointment_id INTEGER REFERENCES appointments(id), exam_id INTEGER REFERENCES exams(id), collected INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(appointment_id,exam_id));
    CREATE TABLE IF NOT EXISTS transfers(id INTEGER PRIMARY KEY, appointment_id INTEGER REFERENCES appointments(id), from_slot INTEGER REFERENCES slots(id), to_slot INTEGER REFERENCES slots(id), reason TEXT NOT NULL, user_id INTEGER REFERENCES users(id), created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id), action TEXT NOT NULL, entity TEXT NOT NULL, entity_id INTEGER, details TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_appointments_slot ON appointments(slot_id,status);
    CREATE INDEX IF NOT EXISTS idx_appointments_ubs ON appointments(ubs_id);
    CREATE INDEX IF NOT EXISTS idx_appointments_patient ON appointments(patient_id);
    CREATE INDEX IF NOT EXISTS idx_agendas_date ON agendas(date,lab_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires);
  `);
  if (!db.prepare('PRAGMA table_info(users)').all().some(column => column.name === 'deleted')) db.exec('ALTER TABLE users ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0');
  if (!db.prepare('PRAGMA table_info(orgs)').all().some(column => column.name === 'active')) db.exec('ALTER TABLE orgs ADD COLUMN active INTEGER NOT NULL DEFAULT 1');
  if (!db.prepare('PRAGMA table_info(orgs)').all().some(column => column.name === 'deleted')) db.exec('ALTER TABLE orgs ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0');
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const tx = fn => { db.exec('BEGIN IMMEDIATE'); try { const result = fn(); db.exec('COMMIT'); return result; } catch (e) { db.exec('ROLLBACK'); throw e; } };
  const audit = (user, action, entity, id, details = {}) => run('INSERT INTO audit(user_id,action,entity,entity_id,details,created_at) VALUES(?,?,?,?,?,?)', user.id, action, entity, id, JSON.stringify(details), new Date().toISOString());
  const roles = (user, ...allowed) => { if (!allowed.includes(user.role)) fail('Seu perfil não tem permissão para esta operação.', 403); };
  const ownLab = (user, labId) => { roles(user, 'admin', 'lab'); if (user.role === 'lab' && user.org_id !== Number(labId)) fail('Acesso restrito ao seu laboratório.', 403); };
  const org = (id, type) => { const row = get('SELECT * FROM orgs WHERE id=? AND type=? AND active=1 AND deleted=0', integer(id, 'Instituição'), type); if (!row) fail('Instituição não encontrada ou inativa.', 404); return row; };
  // Inactive administrators still count: disabling an account must not reopen setup.
  const needsAdministrator = () => !get("SELECT 1 FROM users WHERE role='admin' AND deleted=0 LIMIT 1");
  const setupToken = randomBytes(32).toString('hex');
  const templateConfig = b => { const mode = b.mode; if (!['arrival', 'timed'].includes(mode)) fail('Modalidade inválida.'); const start = str(b.start, 'Início', 5), end = str(b.end, 'Fim', 5); if (timeMinutes(start) >= timeMinutes(end)) fail('O fim deve ser posterior ao início.'); const capacity = integer(b.capacity, 'Capacidade', 1, 1000), interval = integer(b.interval ?? 10, 'Intervalo', 1, 240), perSlot = integer(b.per_slot ?? 1, 'Pacientes por horário', 1, 100); if (mode === 'timed' && Math.ceil(capacity / perSlot) * interval > timeMinutes(end) - timeMinutes(start)) fail('O período não comporta essa quantidade de pacientes e intervalo.'); return { mode, start, end, capacity, interval, per_slot: perSlot }; };
  const createAgenda = (labId, date, config) => {
    const c = templateConfig(config);
    const id = Number(run('INSERT INTO agendas(lab_id,date,mode,start,end) VALUES(?,?,?,?,?)', labId, date, c.mode, c.start, c.end).lastInsertRowid);
    if (c.mode === 'arrival') run('INSERT INTO slots(agenda_id,time,capacity) VALUES(?,?,?)', id, c.start, c.capacity);
    else for (let remaining = c.capacity, time = timeMinutes(c.start); remaining > 0; time += c.interval) { const count = Math.min(c.per_slot, remaining); run('INSERT INTO slots(agenda_id,time,capacity) VALUES(?,?,?)', id, formatMinutes(time), count); remaining -= count; }
    return id;
  };
  if (!get('SELECT id FROM users LIMIT 1')) {
    if (!demo && adminPassword && adminPassword.length < 8) { db.close(); fail('ADMIN_PASSWORD deve ter pelo menos 8 caracteres.'); }
    const initialUsername = demo ? 'admin' : String(adminUsername).trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,80}$/.test(initialUsername)) { db.close(); fail('Usuário administrativo inicial inválido.'); }
    tx(() => {
      run('INSERT OR IGNORE INTO meta(key,value) VALUES(?,?)', 'demo', demo ? '1' : '0');
      if (demo || adminPassword) run('INSERT INTO users(name,username,password,role) VALUES(?,?,?,?)', 'Gestão Municipal', initialUsername, passwordHash(demo ? 'Teste@12345' : adminPassword), 'admin');
      for (const [name, instructions] of [['Hemograma','Confirme o preparo com a equipe da UBS.'],['Glicemia','Siga o preparo informado pela equipe responsável.'],['Colesterol total','Siga o preparo informado pela equipe responsável.'],['Triglicerídeos','Siga o preparo informado pela equipe responsável.'],['TSH','Confirme as orientações com a equipe responsável.'],['Urina tipo I','Solicite à UBS as orientações de coleta.']]) run('INSERT OR IGNORE INTO exams(name,instructions) VALUES(?,?)', name, instructions);
      if (demo) {
        for (const [i, name] of ['Laboratório Central','Laboratório São Lucas','Laboratório Vida'].entries()) {
          const labId = Number(run('INSERT INTO orgs(name,type,address) VALUES(?,?,?)', name, 'lab', `Rua de Demonstração, ${100 + i} — Centro (endereço fictício)`).lastInsertRowid);
          run('INSERT INTO users(name,username,password,role,org_id) VALUES(?,?,?,?,?)', name, `lab${i + 1}`, passwordHash('Teste@12345'), 'lab', labId);
          run('INSERT INTO templates VALUES(?,?,?,?,?,?,?)', labId, i === 1 ? 'timed' : 'arrival', 20, '07:00', '11:00', 10, 1);
          run('INSERT INTO lab_exams SELECT ?,id FROM exams', labId);
        }
        for (const [i, name] of ['UBS Centro','UBS Jardim das Flores','UBS Vila Nova'].entries()) { const id = Number(run('INSERT INTO orgs(name,type,address) VALUES(?,?,?)', name, 'ubs', 'Endereço fictício').lastInsertRowid); run('INSERT INTO users(name,username,password,role,org_id) VALUES(?,?,?,?,?)', name, `ubs${i + 1}`, passwordHash('Teste@12345'), 'ubs', id); }
        for (let n = 0; n < 4; n++) { const week = addDays(monday(businessDate()), n * 7), labId = n % 3 + 1; run('INSERT INTO week_labs VALUES(?,?)', week, labId); for (let d = 0; d < 5; d++) createAgenda(labId, addDays(week, d), get('SELECT * FROM templates WHERE lab_id=?', labId)); }
        const patientId = Number(run('INSERT INTO patients(name,cpf,birth,phone,created_org) VALUES(?,?,?,?,?)', 'Paciente Demonstração', '52998224725', '1990-05-15', '', 4).lastInsertRowid);
        const slot = get('SELECT s.id FROM slots s JOIN agendas a ON a.id=s.agenda_id WHERE a.date>=? ORDER BY a.date,s.time LIMIT 1', businessDate());
        const appId = Number(run('INSERT INTO appointments(code,patient_id,ubs_id,slot_id,created_at) VALUES(?,?,?,?,?)', 'DEMO-0001', patientId, 4, slot.id, new Date().toISOString()).lastInsertRowid);
        run('INSERT INTO appointment_exams VALUES(?,?,0)', appId, 1); run('INSERT INTO appointment_exams VALUES(?,?,0)', appId, 2);
      }
    });
  }
  if (!demo && get('SELECT value FROM meta WHERE key=?', 'demo')?.value === '1') { db.close(); fail('Este banco contém demonstração. Use outro DB_PATH para iniciar um ambiente sem contas de teste.'); }
  const demoDatabase = get('SELECT value FROM meta WHERE key=?', 'demo')?.value === '1';
  // Preserve UBS membership independently of attendance records that expire.
  tx(() => {
    run("INSERT OR IGNORE INTO patient_units SELECT p.id,p.created_org FROM patients p JOIN orgs o ON o.id=p.created_org WHERE o.type='ubs'");
    run('INSERT OR IGNORE INTO patient_units SELECT patient_id,ubs_id FROM appointments');
  });
  run("INSERT OR IGNORE INTO meta(key,value) SELECT 'appointment_next_id',CAST(COALESCE(MAX(id),0)+1 AS TEXT) FROM appointments");
  let lastRetentionDate = null;
  const applyRetention = (date = businessDate()) => {
    validDate(date);
    const expired = all(`SELECT ap.id,a.date FROM appointments ap JOIN slots s ON s.id=ap.slot_id JOIN agendas a ON a.id=s.agenda_id WHERE a.date<=?`, addDays(addMonths(date, -6), 3))
      .filter(a => addMonths(a.date, 6) <= date);
    if (expired.length) tx(() => {
      for (const a of expired) {
        run('INSERT OR IGNORE INTO patient_units SELECT patient_id,ubs_id FROM appointments WHERE id=?', a.id);
        run('DELETE FROM appointment_exams WHERE appointment_id=?', a.id);
        run('DELETE FROM transfers WHERE appointment_id=?', a.id);
        run("DELETE FROM audit WHERE entity='appointment' AND entity_id=?", a.id);
        run('DELETE FROM appointments WHERE id=?', a.id);
      }
    });
    lastRetentionDate = date;
    return { deleted: expired.length, ...reportRetention(date) };
  };
  applyRetention();
  const appointmentQuery = `SELECT ap.*,p.name patient_name,p.cpf,p.birth,p.phone,a.date,a.mode,a.start,a.end,a.closed,a.id agenda_id,a.lab_id,s.time,l.name lab_name,l.address lab_address,u.name ubs_name FROM appointments ap JOIN patients p ON p.id=ap.patient_id JOIN slots s ON s.id=ap.slot_id JOIN agendas a ON a.id=s.agenda_id JOIN orgs l ON l.id=a.lab_id JOIN orgs u ON u.id=ap.ubs_id`;
  const decorate = row => ({ ...row, expires_on: addMonths(row.date,6), exams: all('SELECT e.*,ae.collected FROM appointment_exams ae JOIN exams e ON e.id=ae.exam_id WHERE ae.appointment_id=? ORDER BY e.name', row.id), transfers: all('SELECT t.id,t.reason,t.created_at,a.date old_date,l.name old_lab FROM transfers t JOIN slots s ON s.id=t.from_slot JOIN agendas a ON a.id=s.agenda_id JOIN orgs l ON l.id=a.lab_id WHERE t.appointment_id=? ORDER BY t.id', row.id) });
  const appointment = (user, id) => { const a = get(`${appointmentQuery} WHERE ap.id=?`, integer(id, 'Agendamento')); if (!a) fail('Agendamento não encontrado ou histórico excluído após 6 meses.', 404); if(addMonths(a.date,6)<=businessDate()) fail('Histórico de atendimento excluído após 6 meses.',404); if ((user.role === 'ubs' && a.ubs_id !== user.org_id) || (user.role === 'lab' && a.lab_id !== user.org_id)) fail('Você não tem acesso a este agendamento.', 403); return a; };
  const slotInfo = id => { const slot = get(`SELECT s.*,a.date,a.mode,a.closed,a.lab_id FROM slots s JOIN agendas a ON a.id=s.agenda_id WHERE s.id=?`, integer(id, 'Vaga')); if (!slot) fail('Vaga não encontrada.', 404); if (slot.closed) fail('A agenda está encerrada.'); if (!get('SELECT 1 FROM orgs WHERE id=? AND active=1 AND deleted=0',slot.lab_id)) fail('O laboratório está inativo.'); if (slot.date < businessDate()) fail('Não é possível reservar vagas em datas passadas.'); if (!get('SELECT 1 FROM week_labs WHERE week=? AND lab_id=?', monday(slot.date), slot.lab_id)) fail('Laboratório fora da escala.'); return slot; };
  const occupied = id => get("SELECT COUNT(*) n FROM appointments WHERE slot_id=? AND status!='cancelled'", id).n;
  const supports = (labId, examIds) => { for (const id of examIds) if (!get('SELECT 1 FROM lab_exams WHERE lab_id=? AND exam_id=?', labId, id)) fail('O laboratório não atende todos os exames selecionados.'); };
  const duplicate = (patientId, date, excluding = 0) => get(`SELECT ap.id FROM appointments ap JOIN slots s ON s.id=ap.slot_id JOIN agendas a ON a.id=s.agenda_id WHERE ap.patient_id=? AND a.date=? AND ap.status!='cancelled' AND ap.id!=?`, patientId, date, excluding);
  const loginAttempts = new Map();
  const json = (res, status, body, extra = {}) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...extra }); res.end(JSON.stringify(body)); };
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'no-referrer'); res.setHeader('X-Frame-Options', 'DENY'); res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    if (secureCookies) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    try {
      const url = new URL(req.url, 'http://localhost'), method = req.method;
      let route = url.pathname;
      if (mountPath) {
        if (route === mountPath && ['GET', 'HEAD'].includes(method)) {
          res.writeHead(308, { Location: `${mountPath}/${url.search}` }); res.end(); return;
        }
        if (!route.startsWith(`${mountPath}/`)) fail('Página não encontrada.', 404);
        route = route.slice(mountPath.length);
      }
      if (!route.startsWith('/api/')) {
        if (method !== 'GET' && method !== 'HEAD') fail('Método não permitido.', 405);
        const files = { '/': ['index.html','text/html; charset=utf-8'], '/app.js': ['app.js','text/javascript; charset=utf-8'], '/style.css': ['style.css','text/css; charset=utf-8'] };
        if (!files[route]) fail('Página não encontrada.', 404);
        const [name, type] = files[route];
        const content = method === 'HEAD' ? '' : name === 'index.html'
          ? readFileSync(path.join(root, 'public', name), 'utf8').replaceAll('{{AGENDA_BASE_PATH}}', mountPath)
          : readFileSync(path.join(root, 'public', name));
        res.writeHead(200, { 'Content-Type': type }); res.end(content); return;
      }
      if (lastRetentionDate !== businessDate()) applyRetention();
      if (route === '/api/internal/admin-recovery') {
        const supplied = req.headers['x-guiche-lab-recovery'];
        if (typeof recoverySecret !== 'string' || recoverySecret.length < 64 || typeof supplied !== 'string'
            || Buffer.byteLength(supplied) !== Buffer.byteLength(recoverySecret)
            || !timingSafeEqual(Buffer.from(supplied), Buffer.from(recoverySecret))) fail('Página não encontrada.', 404);
        if (method === 'GET') return json(res,200,{ administrators: all("SELECT id,name,username,active FROM users WHERE role='admin' AND deleted=0 ORDER BY name").map(user => ({ ...user, active: !!user.active })) });
        if (method !== 'POST') fail('Método não permitido.',405);
      }
      let body = {};
      if (!['GET','HEAD'].includes(method)) {
        if (!req.headers['content-type']?.startsWith('application/json')) fail('Envie JSON.', 415);
        let raw = ''; for await (const chunk of req) { raw += chunk; if (Buffer.byteLength(raw) > 65536) fail('Requisição muito grande.', 413); }
        try { body = JSON.parse(raw || '{}'); } catch { fail('JSON inválido.'); }
        if (!body || Array.isArray(body) || typeof body !== 'object') fail('Corpo inválido.');
      }
      if (route === '/api/internal/admin-recovery' && method === 'POST') {
        const id = integer(body.id, 'Administrador');
        const password = str(body.password, 'Nova senha', 200);
        if (password.length < 12 || password !== body.password) fail('Use uma senha de 12 a 200 caracteres, sem espaços nas extremidades.');
        const actor = body.guicheActor;
        if (!actor || typeof actor !== 'object') fail('Responsável inválido.');
        const authorizedBy = { system: 'guiche', memberId: str(actor.memberId, 'Responsável', 160), name: str(actor.name, 'Nome do responsável', 100), username: str(actor.username, 'Usuário do responsável', 100) };
        const value = passwordHash(password);
        const username = tx(() => {
          const target = get("SELECT id,username FROM users WHERE id=? AND role='admin' AND deleted=0", id);
          if (!target) fail('Administrador não encontrado.',404);
          run('UPDATE users SET password=?,active=1 WHERE id=?',value,id);
          run('DELETE FROM sessions WHERE user_id=?',id);
          audit({ id },'admin_recovered','user',id,{ authorizedBy });
          return target.username;
        });
        return json(res,200,{ ok:true, username });
      }
      if (route === '/api/config' && method === 'GET') {
        const bootstrap = needsAdministrator();
        return json(res,200,{ demo: demoDatabase, today: businessDate(), retention: reportRetention(businessDate()), bootstrap, ...(bootstrap ? { bootstrapToken: setupToken } : {}) });
      }
      if (route === '/api/bootstrap' && method === 'POST') {
        if (!needsAdministrator()) fail('O administrador já foi cadastrado. Entre com seu usuário e senha.', 409);
        if (req.headers['x-csrf-token'] !== setupToken) fail('Atualize a página para iniciar o cadastro.', 403);
        if (req.headers.origin && req.headers.origin !== `${secureCookies ? 'https' : 'http'}://${req.headers.host}`)
          fail('Origem não autorizada.', 403);
        const name = str(body.name, 'Nome', 200);
        const username = str(body.username, 'Usuário', 80).toLowerCase();
        if (!/^[a-z0-9._-]{3,80}$/.test(username)) fail('Usuário deve ter entre 3 e 80 letras sem acento, números, ponto, hífen ou sublinhado.');
        const password = str(body.password, 'Senha', 200);
        if (password.length < 12 || password !== body.password) fail('Use uma senha de 12 a 200 caracteres, sem espaços nas extremidades.');
        if (body.confirmPassword !== password) fail('As senhas não coincidem.');
        const passwordValue = passwordHash(password);
        tx(() => {
          if (!needsAdministrator()) fail('O administrador já foi cadastrado. Entre com seu usuário e senha.', 409);
          if (get('SELECT 1 FROM users WHERE username=?', username)) fail('Este usuário já está em uso. Escolha outro nome de acesso.', 409);
          const id = Number(run("INSERT INTO users(name,username,password,role,org_id) VALUES(?,?,?,'admin',NULL)", name, username, passwordValue).lastInsertRowid);
          audit({ id }, 'created', 'user', id, { firstAdministrator: true });
        });
        return json(res,201,{ ok: true });
      }
      if (route === '/api/login' && method === 'POST') {
        const username = str(body.username, 'Usuário', 80).toLowerCase(), password = str(body.password, 'Senha', 200), key = `${req.socket.remoteAddress}:${username}`, now = Date.now();
        for (const [k,v] of loginAttempts) if (v.until < now) loginAttempts.delete(k);
        const attempts = loginAttempts.get(key) || { count:0, until:now+900000 };
        if (attempts.count >= 10) fail('Muitas tentativas. Aguarde 15 minutos.', 429);
        const user = get('SELECT * FROM users WHERE username=? AND active=1 AND deleted=0', username);
        // Even unknown users pay the same password derivation cost.
        const stored = user?.password || `00000000000000000000000000000000:${'0'.repeat(128)}`;
        if (!passwordMatches(password, stored) || !user) { attempts.count++; loginAttempts.set(key,attempts); fail('Usuário ou senha incorretos.',401); }
        loginAttempts.delete(key);
        const token = randomBytes(32).toString('hex'), csrf = randomBytes(24).toString('hex');
        run('DELETE FROM sessions WHERE expires<?',now); run('INSERT INTO sessions VALUES(?,?,?,?)', hash(token), user.id, csrf, now+8*3600000);
        audit(user,'login','user',user.id);
        return json(res,200,{ok:true},{'Set-Cookie':sessionCookie(token, 28800)});
      }
      const token = req.headers.cookie?.split(';').map(s=>s.trim()).find(s=>s.startsWith('agenda_session='))?.slice(15);
      const session = token && get('SELECT s.*,u.name,u.role,u.org_id,u.username FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>? AND u.active=1 AND u.deleted=0',hash(token),Date.now());
      if (!session) fail('Entre novamente para continuar.',401);
      const user = {id:session.user_id,name:session.name,role:session.role,org_id:session.org_id,username:session.username};
      if (!['GET','HEAD'].includes(method) && req.headers['x-csrf-token'] !== session.csrf) fail('Token de segurança inválido. Atualize a página.',403);
      if (route === '/api/me' && method === 'GET') return json(res,200,{user,csrf:session.csrf,demo:demoDatabase,today:businessDate(),retention:reportRetention(businessDate())});
      if (route === '/api/logout' && method === 'POST') { run('DELETE FROM sessions WHERE token=?',session.token); return json(res,200,{ok:true},{'Set-Cookie':sessionCookie('', 0)}); }
      if (route === '/api/password' && method === 'POST') {
        const old = str(body.current,'Senha atual'), next = str(body.password,'Nova senha'); if (next.length<8) fail('Use pelo menos 8 caracteres.');
        const stored = get('SELECT password FROM users WHERE id=?',user.id).password; if (!passwordMatches(old,stored)) fail('Senha atual incorreta.');
        tx(()=>{run('UPDATE users SET password=? WHERE id=?',passwordHash(next),user.id);run('DELETE FROM sessions WHERE user_id=?',user.id);audit(user,'password_changed','user',user.id);}); return json(res,200,{ok:true});
      }
      if (route === '/api/catalog' && method === 'GET') return json(res,200,{ orgs:all('SELECT * FROM orgs WHERE deleted=0 ORDER BY type,name'), exams:all('SELECT * FROM exams ORDER BY name'), labExams:all('SELECT * FROM lab_exams'), weeks:all('SELECT * FROM week_labs ORDER BY week,lab_id'), templates:all("SELECT * FROM templates WHERE ?='admin' OR lab_id=?",user.role,user.org_id) });
      if (route === '/api/agendas' && method === 'GET') {
        const from=validDate(url.searchParams.get('from')||businessDate()),to=validDate(url.searchParams.get('to')||addDays(from,30));if(to<from||from<addMonths(to,-6))fail('Consulte um período de até 6 meses.');
        const agendas=all(`SELECT a.*,l.name lab_name,l.address FROM agendas a JOIN orgs l ON l.id=a.lab_id WHERE a.date BETWEEN ? AND ? AND l.active=1 AND l.deleted=0 AND (?!='lab' OR a.lab_id=?) AND EXISTS(SELECT 1 FROM week_labs w WHERE w.week=date(a.date,'weekday 0','-6 days') AND w.lab_id=a.lab_id) ORDER BY a.date,l.name`,from,to,user.role,user.org_id);
        return json(res,200,agendas.map(a=>({...a,slots:all(`SELECT s.*,s.capacity-(SELECT COUNT(*) FROM appointments ap WHERE ap.slot_id=s.id AND ap.status!='cancelled') available FROM slots s WHERE s.agenda_id=? ORDER BY s.time`,a.id)})));
      }
      if (route === '/api/appointments' && method === 'GET') {
        const from=validDate(url.searchParams.get('from')||businessDate()),to=validDate(url.searchParams.get('to')||from);if(to<from||from<addMonths(to,-6))fail('Consulte um período de até 6 meses.');
        const labId=url.searchParams.get('lab_id')?integer(url.searchParams.get('lab_id'),'Laboratório'):null,ubsId=url.searchParams.get('ubs_id')?integer(url.searchParams.get('ubs_id'),'UBS'):null;
        if (from < reportRetention(businessDate()).earliest_date) fail('Os relatórios ficam disponíveis por 6 meses. Selecione uma data a partir de ' + reportRetention(businessDate()).earliest_date + '.');
        const rows=all(`${appointmentQuery} WHERE a.date BETWEEN ? AND ? AND (?!='ubs' OR ap.ubs_id=?) AND (?!='lab' OR a.lab_id=?) AND (? IS NULL OR a.lab_id=?) AND (? IS NULL OR ap.ubs_id=?) ORDER BY a.date,s.time,p.name`,from,to,user.role,user.org_id,user.role,user.org_id,labId,labId,ubsId,ubsId);
        return json(res,200,rows.map(decorate));
      }
      if (route === '/api/attendance-certificates' && method === 'POST') {
        const appointmentIds = ids(body.appointment_ids);
        const result = tx(() => {
          const records = appointmentIds.map(id => appointment(user, id));
          for (const a of records) {
            if (!a.arrived_at || !['arrived','complete','partial','not_collected'].includes(a.status)) fail('Comprovante de comparecimento exige presença registrada pelo laboratório.');
          }
          for (const a of records) audit(user, 'attendance_certificate_issued', 'appointment', a.id);
          return { issued_at: new Date().toISOString(), issued_by: user.name, appointments: records.map(decorate) };
        });
        return json(res, 200, result);
      }
      if (route === '/api/orgs' && method === 'POST') {
        roles(user,'admin'); const type = body.type; if (!['lab','ubs'].includes(type)) fail('Tipo inválido.');
        const id = tx(()=>{const id=Number(run('INSERT INTO orgs(name,type,address) VALUES(?,?,?)',str(body.name,'Nome'),type,str(body.address,'Endereço',500)).lastInsertRowid); if(type==='lab'){run('INSERT INTO templates VALUES(?,?,?,?,?,?,?)',id,'arrival',20,'07:00','11:00',10,1);run('INSERT INTO lab_exams SELECT ?,id FROM exams',id);} audit(user,'created','org',id);return id;}); return json(res,201,{id});
      }
      if (route === '/api/users' && method === 'GET') { roles(user,'admin'); return json(res,200,all('SELECT id,name,username,role,org_id,active FROM users WHERE deleted=0 ORDER BY name')); }
      if (route === '/api/users' && method === 'POST') {
        roles(user,'admin'); const role = body.role; if(!['admin','lab','ubs'].includes(role)) fail('Perfil inválido.'); const orgId = role==='admin'?null:org(body.org_id,role).id;
        const password = str(body.password,'Senha');if(password.length<8) fail('Use pelo menos 8 caracteres.');const username=str(body.username,'Usuário',80).toLowerCase();if(!/^[a-z0-9._-]+$/.test(username)) fail('Usuário deve conter letras sem acento, números, ponto, hífen ou sublinhado.');
        const id=tx(()=>{const id=Number(run('INSERT INTO users(name,username,password,role,org_id) VALUES(?,?,?,?,?)',str(body.name,'Nome'),username,passwordHash(password),role,orgId).lastInsertRowid);audit(user,'created','user',id);return id;}); return json(res,201,{id});
      }
      if (/^\/api\/orgs\/\d+\/update$/.test(route) && method==='POST') {
        roles(user,'admin'); const id=Number(route.split('/')[3]), existing=get('SELECT * FROM orgs WHERE id=? AND deleted=0',id); if(!existing)fail('Instituição não encontrada.',404);
        const name=str(body.name,'Nome'),address=str(body.address,'Endereço',500);tx(()=>{run('UPDATE orgs SET name=?,address=? WHERE id=?',name,address,id);audit(user,'updated','org',id,{name,address});});return json(res,200,{ok:true});
      }
      if (/^\/api\/orgs\/\d+\/active$/.test(route) && method==='POST') {
        roles(user,'admin');const id=Number(route.split('/')[3]),existing=get('SELECT * FROM orgs WHERE id=? AND deleted=0',id);if(!existing)fail('Instituição não encontrada.',404);if(typeof body.active!=='boolean')fail('Situação inválida.');
        tx(()=>{run('UPDATE orgs SET active=? WHERE id=?',body.active?1:0,id);if(!body.active){run('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE org_id=?)',id);run('UPDATE users SET active=0 WHERE org_id=? AND deleted=0',id);}audit(user,'access_changed','org',id,{active:body.active,name:existing.name});});return json(res,200,{ok:true});
      }
      if (/^\/api\/orgs\/\d+\/remove$/.test(route) && method==='POST') {
        roles(user,'admin'); const id=Number(route.split('/')[3]), existing=get('SELECT * FROM orgs WHERE id=? AND deleted=0',id);if(!existing)fail('Instituição não encontrada.',404);
        tx(()=>{run('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE org_id=?)',id);run('UPDATE users SET active=0,deleted=1 WHERE org_id=?',id);run('UPDATE orgs SET active=0,deleted=1 WHERE id=?',id);audit(user,'removed','org',id,{name:existing.name});});return json(res,200,{ok:true});
      }
      if (/^\/api\/users\/\d+\/update$/.test(route) && method==='POST') {
        roles(user,'admin');const id=Number(route.split('/')[3]),target=get('SELECT * FROM users WHERE id=? AND deleted=0',id);if(!target)fail('Usuário não encontrado.',404);
        const name=str(body.name,'Nome'),username=str(body.username,'Usuário',80).toLowerCase(),password=String(body.password||'');if(!/^[a-z0-9._-]+$/.test(username))fail('Usuário deve conter letras sem acento, números, ponto, hífen ou sublinhado.');if(password && (password.trim()!==password||password.length<8||password.length>200))fail('A nova senha deve ter entre 8 e 200 caracteres e não pode começar ou terminar com espaço.');
        tx(()=>{run('UPDATE users SET name=?,username=?,password=? WHERE id=?',name,username,password?passwordHash(password):target.password,id);if(password||username!==target.username)run('DELETE FROM sessions WHERE user_id=?',id);audit(user,'updated','user',id,{name,username,password_changed:!!password});});return json(res,200,{ok:true,session_ended:id===user.id&&(!!password||username!==target.username)});
      }
      if (/^\/api\/users\/\d+\/remove$/.test(route) && method==='POST') {
        roles(user,'admin');const id=Number(route.split('/')[3]),target=get('SELECT * FROM users WHERE id=? AND deleted=0',id);if(!target)fail('Usuário não encontrado.',404);if(id===user.id)fail('Você não pode remover seu próprio acesso.');if(target.role==='admin'&&target.active&&get("SELECT COUNT(*) n FROM users WHERE role='admin' AND active=1 AND deleted=0").n<=1)fail('É necessário manter um administrador ativo.');
        tx(()=>{run('UPDATE users SET active=0,deleted=1 WHERE id=?',id);run('DELETE FROM sessions WHERE user_id=?',id);audit(user,'removed','user',id,{name:target.name,username:target.username});});return json(res,200,{ok:true});
      }
      if (/^\/api\/users\/\d+\/active$/.test(route) && method==='POST') {
        roles(user,'admin');const id=Number(route.split('/')[3]);if(id===user.id) fail('Você não pode desativar seu próprio acesso.');const target=get('SELECT * FROM users WHERE id=? AND deleted=0',id);if(!target)fail('Usuário não encontrado.',404);if(typeof body.active!=='boolean')fail('Situação inválida.');if(body.active&&target.org_id&&!get('SELECT 1 FROM orgs WHERE id=? AND active=1 AND deleted=0',target.org_id))fail('Ative a instituição antes de ativar o usuário.',409);tx(()=>{run('UPDATE users SET active=? WHERE id=?',body.active?1:0,id);run('DELETE FROM sessions WHERE user_id=?',id);audit(user,'access_changed','user',id,{active:body.active});});return json(res,200,{ok:true});
      }
      if (route === '/api/exams' && method === 'POST') { roles(user,'admin'); const id=tx(()=>{const id=Number(run('INSERT INTO exams(name,instructions) VALUES(?,?)',str(body.name,'Nome'),String(body.instructions||'').slice(0,1000)).lastInsertRowid);audit(user,'created','exam',id);return id;});return json(res,201,{id}); }
      if (route === '/api/templates' && method === 'POST') {
        const labId=org(body.lab_id,'lab').id;ownLab(user,labId);const c=templateConfig(body);const examIds=ids(body.exam_ids);for(const id of examIds)if(!get('SELECT 1 FROM exams WHERE id=?',id))fail('Exame inválido.');
        tx(()=>{run('INSERT INTO templates VALUES(?,?,?,?,?,?,?) ON CONFLICT(lab_id) DO UPDATE SET mode=excluded.mode,capacity=excluded.capacity,start=excluded.start,end=excluded.end,interval=excluded.interval,per_slot=excluded.per_slot',labId,c.mode,c.capacity,c.start,c.end,c.interval,c.per_slot);run('DELETE FROM lab_exams WHERE lab_id=?',labId);for(const id of examIds)run('INSERT INTO lab_exams VALUES(?,?)',labId,id);audit(user,'template_changed','org',labId,c);});return json(res,200,{ok:true});
      }
      if (route === '/api/weeks' && method === 'POST') {
        roles(user,'admin');const week=validDate(body.week);if(monday(week)!==week)fail('Selecione a segunda-feira inicial da semana.');const labs=ids(body.lab_ids);if(labs.length>2)fail('Selecione no máximo dois laboratórios.');for(const id of labs)org(id,'lab');
        tx(()=>{
          for(const previous of all('SELECT lab_id FROM week_labs WHERE week=?',week)) if(!labs.includes(previous.lab_id)) {
            if(get(`SELECT 1 FROM appointments ap JOIN slots s ON s.id=ap.slot_id JOIN agendas a ON a.id=s.agenda_id WHERE a.lab_id=? AND a.date BETWEEN ? AND ? AND ap.status!='cancelled' LIMIT 1`,previous.lab_id,week,addDays(week,6)))fail('Transfira os agendamentos antes de remover o laboratório da escala.');
            run('DELETE FROM week_labs WHERE week=? AND lab_id=?',week,previous.lab_id);
          }
          for(const labId of labs){run('INSERT OR IGNORE INTO week_labs VALUES(?,?)',week,labId);const template=get('SELECT * FROM templates WHERE lab_id=?',labId);for(let d=0;d<5;d++){const date=addDays(week,d);if(!get('SELECT id FROM agendas WHERE lab_id=? AND date=?',labId,date))createAgenda(labId,date,template);}}
          audit(user,'week_configured','week',null,{week,lab_ids:labs});
        });return json(res,200,{ok:true});
      }
      if (route === '/api/agendas' && method === 'POST') {
        const labId=org(body.lab_id,'lab').id;ownLab(user,labId);const date=validDate(body.date),c=templateConfig(body);if(date<businessDate())fail('Configure uma data atual ou futura.');if(!get('SELECT 1 FROM week_labs WHERE week=? AND lab_id=?',monday(date),labId))fail('O laboratório precisa estar escalado nessa semana.');
        const id=tx(()=>{const existing=get('SELECT * FROM agendas WHERE lab_id=? AND date=?',labId,date);if(existing){if(existing.closed)fail('Agenda encerrada não pode ser alterada.');if(get('SELECT 1 FROM appointments ap JOIN slots s ON s.id=ap.slot_id WHERE s.agenda_id=? LIMIT 1',existing.id))fail('Esta agenda tem histórico de reservas. Use o ajuste de capacidade por horário.');run('DELETE FROM agendas WHERE id=?',existing.id);}const id=createAgenda(labId,date,c);audit(user,'agenda_configured','agenda',id,c);return id;});return json(res,201,{id});
      }
      if (/^\/api\/slots\/\d+$/.test(route) && method==='POST') {
        const id=Number(route.split('/')[3]);const s=get('SELECT s.*,a.lab_id,a.closed FROM slots s JOIN agendas a ON a.id=s.agenda_id WHERE s.id=?',id);if(!s)fail('Horário não encontrado.',404);ownLab(user,s.lab_id);if(s.closed)fail('Agenda encerrada.');const capacity=integer(body.capacity,'Capacidade',1,1000);tx(()=>{if(capacity<occupied(id))fail('Capacidade inferior às reservas confirmadas.');run('UPDATE slots SET capacity=? WHERE id=?',capacity,id);audit(user,'capacity_changed','slot',id,{capacity});});return json(res,200,{ok:true});
      }
      if (route === '/api/patients' && method==='GET') {
        roles(user,'admin','ubs');const q=String(url.searchParams.get('q')||'').slice(0,100);if(q.length<3)return json(res,200,[]);
        return json(res,200,all(`SELECT p.* FROM patients p WHERE (p.name LIKE ? OR p.cpf LIKE ?) AND (?='admin' OR p.created_org=? OR EXISTS(SELECT 1 FROM patient_units pu WHERE pu.patient_id=p.id AND pu.ubs_id=?)) ORDER BY p.name LIMIT 8`,`%${q}%`,`%${q.replace(/[.\- ]/g,'')}%`,user.role,user.org_id,user.org_id));
      }
      if (route === '/api/patients' && method==='POST') {
        roles(user,'admin','ubs');const name=str(body.name,'Nome'),cpf=String(body.cpf||'').replace(/\D/g,''),birth=validDate(body.birth);if(!validCpf(cpf))fail('CPF inválido.');if(birth>businessDate()||birth<'1900-01-01')fail('Data de nascimento inválida.');const phone=String(body.phone||'').trim();if(phone.length>30)fail('Telefone inválido.');
        if(get('SELECT id FROM patients WHERE cpf=?',cpf))fail('CPF já cadastrado. Consulte a busca ou solicite apoio à gestão municipal.',409);
        const id=tx(()=>{const id=Number(run('INSERT INTO patients(name,cpf,birth,phone,created_org) VALUES(?,?,?,?,?)',name,cpf,birth,phone,user.org_id).lastInsertRowid);if(user.org_id)run('INSERT OR IGNORE INTO patient_units VALUES(?,?)',id,user.org_id);audit(user,'created','patient',id);return id;});return json(res,201,{id});
      }
      if (route === '/api/appointments' && method==='POST') {
        roles(user,'ubs','admin');const patientId=integer(body.patient_id,'Paciente'),examIds=ids(body.exam_ids),ubsId=user.role==='ubs'?user.org_id:org(body.ubs_id,'ubs').id;
        const patient=get('SELECT * FROM patients WHERE id=?',patientId);if(!patient)fail('Paciente não encontrado.',404);if(user.role==='ubs'&&patient.created_org!==user.org_id&&!get('SELECT 1 FROM patient_units WHERE patient_id=? AND ubs_id=?',patientId,user.org_id))fail('Paciente fora da sua unidade. Solicite apoio à gestão.',403);
        const id=tx(()=>{const slot=slotInfo(body.slot_id);if(occupied(slot.id)>=slot.capacity)fail('Essa vaga acabou de ser preenchida. Selecione outra.',409);supports(slot.lab_id,examIds);if(duplicate(patientId,slot.date))fail('O paciente já possui agendamento ativo nesta data.',409);const code=randomBytes(6).toString('hex').toUpperCase();const id=Number(get("SELECT value FROM meta WHERE key='appointment_next_id'").value);run("UPDATE meta SET value=? WHERE key='appointment_next_id'",String(id+1));run('INSERT INTO appointments(id,code,patient_id,ubs_id,slot_id,created_at) VALUES(?,?,?,?,?,?)',id,code,patientId,ubsId,slot.id,new Date().toISOString());for(const examId of examIds)run('INSERT INTO appointment_exams VALUES(?,?,0)',id,examId);run('INSERT OR IGNORE INTO patient_units VALUES(?,?)',patientId,ubsId);audit(user,'booked','appointment',id,{slot_id:slot.id,ubs_id:ubsId});return id;});return json(res,201,decorate(appointment(user,id)));
      }
      if (/^\/api\/appointments\/\d+$/.test(route) && method==='GET') return json(res,200,decorate(appointment(user,route.split('/')[3])));
      if (/^\/api\/appointments\/\d+\/cancel$/.test(route)&&method==='POST') {
        roles(user,'ubs');const id=Number(route.split('/')[3]),reason=str(body.reason,'Motivo',500);tx(()=>{const a=appointment(user,id);if(a.closed||a.status!=='scheduled')fail('Somente reservas sem presença e de agenda aberta podem ser canceladas.');run("UPDATE appointments SET status='cancelled',note=?,version=version+1 WHERE id=?",reason,id);audit(user,'cancelled','appointment',id,{reason});});return json(res,200,{ok:true});
      }
      if (/^\/api\/appointments\/\d+\/arrival$/.test(route)&&method==='POST') {
        roles(user,'lab');const id=Number(route.split('/')[3]);tx(()=>{const a=appointment(user,id);if(a.closed||a.status!=='scheduled')fail('Este agendamento não permite registrar chegada.');if(a.date>businessDate())fail('A chegada só pode ser registrada na data do atendimento ou depois.');run("UPDATE appointments SET status='arrived',arrived_at=?,version=version+1 WHERE id=?",new Date().toISOString(),id);audit(user,'arrived','appointment',id);});return json(res,200,{ok:true});
      }
      if (/^\/api\/appointments\/\d+\/collection$/.test(route)&&method==='POST') {
        roles(user,'lab');const id=Number(route.split('/')[3]),note=String(body.note||'').trim();if(note.length>500)fail('Motivo deve ter até 500 caracteres.');
        tx(()=>{const a=appointment(user,id);if(a.closed||a.status!=='arrived')fail('Registre a chegada antes da coleta.');const selected=Array.isArray(body.collected_ids)&&body.collected_ids.length?ids(body.collected_ids):[];const expected=all('SELECT exam_id FROM appointment_exams WHERE appointment_id=?',id).map(x=>x.exam_id);if(selected.some(x=>!expected.includes(x)))fail('Exame não solicitado.');const status=selected.length===expected.length?'complete':selected.length?'partial':'not_collected';if(status!=='complete'&&!note)fail('Informe o motivo da coleta parcial ou não realizada.');for(const examId of expected)run('UPDATE appointment_exams SET collected=? WHERE appointment_id=? AND exam_id=?',selected.includes(examId)?1:0,id,examId);run('UPDATE appointments SET status=?,note=?,collection_at=?,version=version+1 WHERE id=?',status,note,new Date().toISOString(),id);audit(user,'collection_recorded','appointment',id,{status,collected_ids:selected,note});});return json(res,200,{ok:true});
      }
      if (/^\/api\/agendas\/\d+\/close$/.test(route)&&method==='POST') {
        roles(user,'lab');const id=Number(route.split('/')[3]);tx(()=>{const a=get('SELECT * FROM agendas WHERE id=?',id);if(!a)fail('Agenda não encontrada.',404);ownLab(user,a.lab_id);if(a.closed)fail('Agenda já encerrada.');if(a.date>businessDate())fail('Não é possível encerrar uma agenda futura.');if(get("SELECT 1 FROM appointments ap JOIN slots s ON s.id=ap.slot_id WHERE s.agenda_id=? AND ap.status='arrived'",id))fail('Conclua o registro da coleta dos pacientes que já chegaram.');const pending=all("SELECT ap.id FROM appointments ap JOIN slots s ON s.id=ap.slot_id WHERE s.agenda_id=? AND ap.status='scheduled'",id);for(const ap of pending){run("UPDATE appointments SET status='absent',version=version+1 WHERE id=?",ap.id);audit(user,'absent','appointment',ap.id);}run('UPDATE agendas SET closed=1 WHERE id=?',id);audit(user,'closed','agenda',id,{absent:pending.length});});return json(res,200,{ok:true});
      }
      if (['/api/transfers','/api/transfers/preview'].includes(route)&&method==='POST') {
        roles(user,'admin');const appIds=ids(body.appointment_ids),reason=str(body.reason,'Motivo da transferência',500);
        const result=tx(()=>{const destination=slotInfo(body.slot_id);const list=appIds.map(id=>appointment(user,id));for(const a of list){if(a.status!=='scheduled'||a.closed)fail('Apenas agendamentos sem presença e de agenda aberta podem ser transferidos.');if(a.lab_id===destination.lab_id)fail('Escolha um laboratório de destino diferente.');supports(destination.lab_id,all('SELECT exam_id FROM appointment_exams WHERE appointment_id=?',a.id).map(x=>x.exam_id));if(duplicate(a.patient_id,destination.date,a.id))fail('Um paciente já possui reserva na data de destino.');}if(new Set(list.map(a=>a.patient_id)).size!==list.length)fail('Selecione somente um agendamento por paciente.');if(occupied(destination.id)+list.length>destination.capacity)fail('Vagas insuficientes no horário de destino. A transferência inteira foi cancelada.',409);
          if(route.endsWith('/preview'))return{count:list.length,destination,patients:list.map(a=>({name:a.patient_name,from_lab:a.lab_name,from_date:a.date}))};
          for(const a of list){run('INSERT INTO transfers(appointment_id,from_slot,to_slot,reason,user_id,created_at) VALUES(?,?,?,?,?,?)',a.id,a.slot_id,destination.id,reason,user.id,new Date().toISOString());run('UPDATE appointments SET slot_id=?,version=version+1 WHERE id=?',destination.id,a.id);audit(user,'transferred','appointment',a.id,{from_slot:a.slot_id,to_slot:destination.id,reason});}return{count:list.length};});return json(res,200,result);
      }
      if (route==='/api/audit'&&method==='GET'){roles(user,'admin');return json(res,200,all('SELECT a.*,u.name user_name FROM audit a JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 200'));}
      fail('Operação não encontrada.',404);
    } catch(e) {
      if(res.headersSent){res.end();return;}
      let status=e.status||500,message=e.message;
      if(message?.includes('UNIQUE constraint failed')){status=409;message='Já existe um cadastro com esses dados.';}
      if(status===500){console.error('Falha interna:',e.code||e.name);message='Não foi possível concluir a operação. Tente novamente.';}
      json(res,status,{error:message});
    }
  });
  server.requestTimeout=15000;server.headersTimeout=10000;
  const retentionTimer = setInterval(() => { try { if(lastRetentionDate!==businessDate()) applyRetention(); } catch(e) { console.error('Falha na limpeza de retenção:',e.code||e.name); } }, 60000);
  retentionTimer.unref();
  return { server, db, applyRetention, close:()=>new Promise(resolve=>server.close(()=>{clearInterval(retentionTimer);db.close();resolve();})) };
}

export function startServerFromEnvironment(env = process.env, { demo = process.argv.includes('--demo') } = {}) {
  const dbPath = env.DB_PATH || path.join(root, 'data', demo ? 'demo.sqlite' : 'agenda.sqlite');
  const basePath = normalizeBasePath(env.BASE_PATH || '');
  const app = createApplication({ demo, dbPath, basePath, adminPassword: '', secureCookies: env.COOKIE_SECURE === '1' });
  const port = Number(env.PORT || 3000), host = env.HOST || '127.0.0.1';
  app.server.listen(port, host, () => console.log(`Agenda Municipal: http://${host}:${app.server.address().port}${basePath}/\n${demo ? 'Demonstração — utilize apenas dados fictícios.' : 'Ambiente sem contas de demonstração.'}`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { app.close().then(() => process.exit(0)); });
  return app;
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try { startServerFromEnvironment(); } catch(e){console.error(e.message);process.exitCode=1;}
}
