import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApplication, monday, validCpf, addMonths, reportRetention } from '../server.mjs';

function cpfFor(n){let s=String(n).padStart(9,'0');for(let size=9;size<=10;size++){let sum=0;for(let i=0;i<size;i++)sum+=Number(s[i])*(size+1-i);s+=String((sum*10%11)%10);}return s;}
async function fixture(t, config={}){
  const basePath=process.env.TEST_BASE_PATH||'';
  const app=createApplication({dbPath:':memory:',demo:true,basePath,...config});app.server.listen(0,'127.0.0.1');await once(app.server,'listening');const url=`http://127.0.0.1:${app.server.address().port}${basePath}`;t.after(()=>app.close());
  async function actor(username,password='Teste@12345'){let cookie='',csrf='';async function request(route,data,extra={}){const res=await fetch(url+'/api'+route,{method:data===undefined?'GET':'POST',headers:{...(data===undefined?{}:{'Content-Type':'application/json','X-CSRF-Token':csrf}),Cookie:cookie,...extra},body:data===undefined?undefined:JSON.stringify(data)});if(res.headers.get('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0];return{status:res.status,body:await res.json()};}assert.equal((await request('/login',{username,password})).status,200);const me=(await request('/me')).body;csrf=me.csrf;return{request,me,async ok(route,data){const res=await request(route,data);assert.ok(res.status<300,`${route}: ${res.status} ${JSON.stringify(res.body)}`);return res.body;}};}
  const [admin,ubs1,ubs2,lab1,lab2]=await Promise.all(['admin','ubs1','ubs2','lab1','lab2'].map(name=>actor(name)));const today=admin.me.today;
  await admin.ok('/weeks',{week:monday(today),lab_ids:[1,2]});await ubs1.ok('/appointments/1/cancel',{reason:'Preparação da base isolada de testes'});
  let agendas=await admin.ok(`/agendas?from=${today}&to=${today}`);for(const labId of [1,2])if(!agendas.some(a=>a.lab_id===labId))await admin.ok('/agendas',{lab_id:labId,date:today,mode:'arrival',capacity:20,start:'07:00',end:'11:00',interval:10,per_slot:1});
  agendas=await admin.ok(`/agendas?from=${today}&to=${today}`);const a1=agendas.find(a=>a.lab_id===1),a2=agendas.find(a=>a.lab_id===2);let serial=123456700;
  async function patient(actor=ubs1){serial++;return actor.ok('/patients',{name:`Paciente Fictício ${serial}`,cpf:cpfFor(serial),birth:'1990-01-01'});}
  async function book(actor=ubs1,slot=a1.slots[0].id,exams=[1,2]){const p=await patient(actor);return actor.ok('/appointments',{patient_id:p.id,slot_id:slot,exam_ids:exams});}
  return{app,url,actor,admin,ubs1,ubs2,lab1,lab2,today,a1,a2,patient,book};
}

test('Validação de CPF e semana',()=>{assert.equal(validCpf('52998224725'),true);assert.equal(validCpf('11111111111'),false);assert.equal(validCpf('52998224724'),false);assert.equal(monday('2026-11-20'),'2026-11-16');assert.equal(monday('2026-11-22'),'2026-11-16');});
test('Banco novo sem demonstração inicia com apenas um administrador e sem dados fictícios',()=>{const app=createApplication({dbPath:':memory:',demo:false,adminPassword:'SenhaInicial@123'});try{assert.deepEqual(app.db.prepare('SELECT username,role,active FROM users').all().map(row=>({...row})),[{username:'admin',role:'admin',active:1}]);for(const table of ['patients','orgs','appointments'])assert.equal(app.db.prepare(`SELECT count(*) n FROM ${table}`).get().n,0);}finally{app.db.close();}});
test('Cadastro, edição e remoção preservam acessos e histórico',async t=>{const f=await fixture(t);const org=await f.admin.ok('/orgs',{name:'UBS Editável',type:'ubs',address:'Rua A'});const u=await f.admin.ok('/users',{name:'Operador',username:'operador',password:'senha123',role:'ubs',org_id:org.id});const actor=await f.actor('operador','senha123');assert.equal((await actor.request(`/orgs/${org.id}/update`,{name:'Não permitido',address:'Rua B'})).status,403);await f.admin.ok(`/orgs/${org.id}/update`,{name:'UBS Atualizada',address:'Rua B'});assert.equal((await f.admin.request(`/users/${u.id}/update`,{name:'Operador Atual',username:'novo',password:'curta'})).status,400);await f.admin.ok(`/users/${u.id}/update`,{name:'Operador Atual',username:'novo',password:'nova1234'});assert.equal((await actor.request('/me')).status,401);const changed=await f.actor('novo','nova1234');await f.admin.ok(`/users/${u.id}/remove`,{});assert.equal((await changed.request('/me')).status,401);assert.equal((await f.admin.request(`/users/${u.id}/active`,{active:true})).status,404);assert.ok(!(await f.admin.ok('/users')).some(x=>x.id===u.id));await f.admin.ok(`/orgs/${org.id}/remove`,{});assert.ok(!(await f.admin.ok('/catalog')).orgs.some(x=>x.id===org.id));assert.ok((await f.admin.ok('/audit')).some(x=>x.action==='removed'&&x.entity==='user'&&x.entity_id===u.id));assert.equal((await f.admin.request(`/users/${f.admin.me.user.id}/remove`,{})).status,400);});
test('Instituição desativada revoga todos os acessos e remoção preserva histórico',async t=>{const f=await fixture(t);const org=await f.admin.ok('/orgs',{name:'UBS para teste',type:'ubs',address:'Rua A'});const u1=await f.admin.ok('/users',{name:'Pessoa 1',username:'pessoa1',password:'senha123',role:'ubs',org_id:org.id});const u2=await f.admin.ok('/users',{name:'Pessoa 2',username:'pessoa2',password:'senha123',role:'ubs',org_id:org.id});const a=await f.actor('pessoa1','senha123'),b=await f.actor('pessoa2','senha123');const appointment=await f.book(a);await f.admin.ok(`/orgs/${org.id}/active`,{active:false});assert.equal((await a.request('/me')).status,401);assert.equal((await b.request('/me')).status,401);assert.equal((await f.admin.ok('/users')).filter(u=>[u1.id,u2.id].includes(u.id)&&u.active===0).length,2);assert.equal((await f.admin.request('/users',{name:'Outra',username:'outra',password:'senha123',role:'ubs',org_id:org.id})).status,404);assert.equal((await f.admin.request(`/users/${u1.id}/active`,{active:true})).status,409);await f.admin.ok(`/orgs/${org.id}/active`,{active:true});assert.equal((await f.admin.ok('/users')).find(u=>u.id===u1.id).active,0);await f.admin.ok(`/users/${u1.id}/active`,{active:true});const resumed=await f.actor('pessoa1','senha123');await f.admin.ok(`/orgs/${org.id}/remove`,{});assert.equal((await resumed.request('/me')).status,401);assert.ok(!(await f.admin.ok('/users')).some(u=>[u1.id,u2.id].includes(u.id)));assert.ok(!(await f.admin.ok('/catalog')).orgs.some(o=>o.id===org.id));assert.equal((await f.admin.ok(`/appointments/${appointment.id}`)).ubs_id,org.id);});
test('Busca de pacientes limita resultados a oito e respeita a UBS',async t=>{const f=await fixture(t);for(let i=0;i<10;i++) await f.patient(f.ubs1);await f.patient(f.ubs2);const results=await f.ubs1.ok('/patients?q=Paciente');assert.equal(results.length,8);assert.ok(results.every(p=>p.created_org===f.ubs1.me.user.org_id));});
test('Retenção usa meses de calendário, inclusive fim de mês e ano bissexto',()=>{
  assert.equal(addMonths('2026-08-31',6),'2027-02-28');
  assert.equal(addMonths('2023-08-31',6),'2024-02-29');
  assert.equal(reportRetention('2027-02-28').earliest_date,'2026-09-01');
  assert.equal(reportRetention('2026-11-23').earliest_date,'2026-05-24');
});
test('Relação diária é restrita à UBS de origem; administrador e laboratório recebem o conjunto permitido',async t=>{
  const f=await fixture(t),a=await f.book(),b=await f.book(f.ubs2),c=await f.book(f.ubs2,f.a2.slots[0].id);
  const query=`/appointments?from=${f.today}&to=${f.today}`;
  const activeIds=rows=>rows.filter(x=>x.status!=='cancelled').map(x=>x.id).sort((x,y)=>x-y);
  assert.deepEqual(activeIds(await f.ubs1.ok(query)),[a.id]);
  assert.deepEqual(activeIds(await f.ubs2.ok(query)),[b.id,c.id]);
  assert.deepEqual(activeIds(await f.lab1.ok(query)),[a.id,b.id]);
  assert.deepEqual(activeIds(await f.lab2.ok(query)),[c.id]);
  assert.deepEqual(activeIds(await f.admin.ok(query)),[a.id,b.id,c.id]);
  // Client-supplied filters can narrow results but never expand institution access.
  assert.deepEqual(await f.ubs1.ok(query+`&ubs_id=${f.ubs2.me.user.org_id}`),[]);
  assert.deepEqual(await f.ubs1.ok(query+`&lab_id=2&ubs_id=${f.ubs2.me.user.org_id}`),[]);
  assert.deepEqual(await f.lab1.ok(query+'&lab_id=2'),[]);
  await f.lab1.ok(`/appointments/${a.id}/arrival`,{});await f.lab1.ok(`/appointments/${b.id}/arrival`,{});
  assert.equal((await f.lab1.ok('/attendance-certificates',{appointment_ids:[a.id,b.id]})).appointments.length,2);
  assert.equal((await f.ubs1.request('/attendance-certificates',{appointment_ids:[b.id]})).status,403);
  assert.equal((await f.ubs1.request(`/appointments/${b.id}`)).status,403);
  assert.equal((await f.lab1.request(`/appointments/${c.id}`)).status,403);
});
test('Paciente vinculado a duas UBS não compartilha relatórios entre elas, inclusive após transferência',async t=>{
  const f=await fixture(t),a=await f.book();
  const agendas=await f.admin.ok(`/agendas?from=${f.today}&to=${addMonths(f.today,1)}`);
  const next=agendas.find(x=>x.lab_id===1&&x.date>f.today);assert.ok(next);
  const b=await f.admin.ok('/appointments',{patient_id:a.patient_id,ubs_id:f.ubs2.me.user.org_id,slot_id:next.slots[0].id,exam_ids:[1]});
  assert.ok((await f.ubs2.ok(`/patients?q=${a.cpf}`)).some(p=>p.id===a.patient_id));
  const query=`/appointments?from=${f.today}&to=${next.date}`;
  assert.ok((await f.ubs1.ok(query)).every(row=>row.ubs_id===f.ubs1.me.user.org_id));
  assert.deepEqual((await f.ubs2.ok(query)).map(row=>row.id),[b.id]);
  assert.equal((await f.ubs2.request(`/appointments/${a.id}`)).status,403);
  assert.equal((await f.ubs1.request(`/appointments/${b.id}`)).status,403);
  await f.admin.ok('/transfers',{appointment_ids:[a.id],slot_id:f.a2.slots[0].id,reason:'Teste de manutenção da UBS de origem'});
  await f.lab2.ok(`/appointments/${a.id}/arrival`,{});
  assert.equal((await f.ubs1.ok('/attendance-certificates',{appointment_ids:[a.id]})).appointments[0].ubs_id,f.ubs1.me.user.org_id);
  assert.equal((await f.ubs2.request('/attendance-certificates',{appointment_ids:[a.id]})).status,403);
  assert.equal((await f.lab1.request(`/appointments/${a.id}`)).status,403);
});
test('Usuários da mesma UBS compartilham os relatórios da unidade, sem acesso às demais',async t=>{
  const f=await fixture(t),a=await f.book(),b=await f.book(f.ubs2);
  await f.admin.ok('/users',{name:'Segundo operador UBS Centro',username:'operador_centro_2',password:'SenhaIndividual@123',role:'ubs',org_id:f.ubs1.me.user.org_id});
  const colleague=await f.actor('operador_centro_2','SenhaIndividual@123');
  assert.equal((await colleague.ok(`/appointments/${a.id}`)).id,a.id);
  assert.equal((await colleague.request(`/appointments/${b.id}`)).status,403);
});
test('Administrador consulta todas as UBS e laboratórios e emite comparecimento sem exigir coleta',async t=>{
  const f=await fixture(t),a=await f.book(),b=await f.book(f.ubs2,f.a2.slots[0].id);
  const rows=await f.admin.ok(`/appointments?from=${f.today}&to=${f.today}`);
  assert.ok(rows.some(x=>x.id===a.id&&x.ubs_id===f.ubs1.me.user.org_id));assert.ok(rows.some(x=>x.id===b.id&&x.lab_id===2));
  assert.equal((await f.admin.request('/attendance-certificates',{appointment_ids:[a.id]})).status,400);
  await f.lab1.ok(`/appointments/${a.id}/arrival`,{});await f.lab2.ok(`/appointments/${b.id}/arrival`,{});
  await f.lab1.ok(`/appointments/${a.id}/collection`,{collected_ids:[],note:'Paciente compareceu, mas não foi possível coletar.'});
  const docs=await f.admin.ok('/attendance-certificates',{appointment_ids:[a.id,b.id]});
  assert.equal(docs.appointments.length,2);assert.equal(docs.issued_by,'Gestão Municipal');
  assert.equal(docs.appointments.find(x=>x.id===a.id).status,'not_collected');assert.ok(docs.appointments.every(x=>x.arrived_at));
  assert.equal((await f.ubs1.request('/attendance-certificates',{appointment_ids:[b.id]})).status,403);
  assert.equal((await f.lab2.request('/attendance-certificates',{appointment_ids:[a.id]})).status,403);
  const count=f.app.db.prepare("SELECT count(*) n FROM audit WHERE action='attendance_certificate_issued'").get().n;
  assert.equal((await f.ubs1.request('/attendance-certificates',{appointment_ids:[a.id,b.id]})).status,403);
  assert.equal(f.app.db.prepare("SELECT count(*) n FROM audit WHERE action='attendance_certificate_issued'").get().n,count);
});
test('Novo laboratório e nova UBS entram na escala e atendem sem alterar reservas existentes',async t=>{
  const f=await fixture(t),old=await f.book();
  const lab=await f.admin.ok('/orgs',{name:'Laboratório Adicional de Testes',type:'lab',address:'Rua Fictícia, 40'});
  const unit=await f.admin.ok('/orgs',{name:'UBS Adicional de Testes',type:'ubs',address:'Rua Fictícia, 50'});
  assert.ok(lab.id>3);assert.ok(unit.id>3);
  await f.admin.ok('/users',{name:'Operador da nova UBS',username:'ubs_nova',password:'SenhaNova@12345',role:'ubs',org_id:unit.id});
  await f.admin.ok('/users',{name:'Operador do novo laboratório',username:'lab_novo',password:'SenhaNova@12345',role:'lab',org_id:lab.id});
  await f.admin.ok('/weeks',{week:monday(f.today),lab_ids:[1,lab.id]});
  let rows=await f.admin.ok(`/agendas?from=${f.today}&to=${f.today}`);
  if(!rows.some(a=>a.lab_id===lab.id))await f.admin.ok('/agendas',{lab_id:lab.id,date:f.today,mode:'arrival',capacity:20,start:'07:00',end:'11:00',interval:10,per_slot:1});
  rows=await f.admin.ok(`/agendas?from=${f.today}&to=${f.today}`);const agenda=rows.find(a=>a.lab_id===lab.id);
  assert.ok(agenda);assert.equal(agenda.slots.reduce((n,s)=>n+s.available,0),20);
  const newUnit=await f.actor('ubs_nova','SenhaNova@12345');
  const newLab=await f.actor('lab_novo','SenhaNova@12345');
  const patient=await newUnit.ok('/patients',{name:'Paciente da UBS nova',cpf:cpfFor(987654321),birth:'1988-03-01'});
  const booking=await newUnit.ok('/appointments',{patient_id:patient.id,slot_id:agenda.slots[0].id,exam_ids:[1,2]});
  await newLab.ok(`/appointments/${booking.id}/arrival`,{});
  await newLab.ok(`/appointments/${booking.id}/collection`,{collected_ids:[1,2],note:''});
  assert.equal((await newUnit.ok(`/appointments/${booking.id}`)).status,'complete');
  assert.equal((await f.admin.ok('/attendance-certificates',{appointment_ids:[booking.id]})).appointments[0].lab_id,lab.id);
  assert.equal(booking.lab_id,lab.id);assert.equal(booking.ubs_id,unit.id);
  assert.equal((await f.ubs1.ok(`/appointments/${old.id}`)).slot_id,old.slot_id);
  assert.equal((await f.ubs1.request(`/appointments/${booking.id}`)).status,403);
  const catalog=await f.admin.ok('/catalog');assert.ok(catalog.templates.some(x=>x.lab_id===lab.id));
  assert.ok(catalog.orgs.some(x=>x.id===unit.id));
});
test('Reinício limpa o banco existente, preserva cadastros e não reutiliza identificadores de agendamentos',async t=>{
  const dir=mkdtempSync(path.join(os.tmpdir(),'agenda-retencao-')),dbPath=path.join(dir,'agenda.sqlite');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  let app=createApplication({dbPath,demo:true,currentDate:()=> '2026-01-15'});
  app.db.prepare("UPDATE patients SET name='Paciente Permanente' WHERE id=1").run();
  app.db.prepare('UPDATE appointments SET ubs_id=5 WHERE id=1').run();
  // Emulate an older installation without the independent patient-to-UBS relationship.
  app.db.prepare('DELETE FROM patient_units WHERE ubs_id=5').run();
  await app.close();
  app=createApplication({dbPath,demo:true,currentDate:()=> '2026-07-15'});
  try{
    assert.equal(app.db.prepare('SELECT count(*) n FROM appointments').get().n,0);
    assert.equal(app.db.prepare('SELECT count(*) n FROM appointment_exams').get().n,0);
    assert.equal(app.db.prepare('SELECT name FROM patients WHERE id=1').get().name,'Paciente Permanente');
    assert.ok(app.db.prepare('SELECT 1 FROM patient_units WHERE patient_id=1 AND ubs_id=5').get());
    assert.ok(Number(app.db.prepare("SELECT value FROM meta WHERE key='appointment_next_id'").get().value)>1);
    assert.equal(app.db.prepare('PRAGMA foreign_key_check').all().length,0);
    assert.equal(app.applyRetention().deleted,0);
  }finally{await app.close();}
});
test('Limpeza de transferência vencida preserva atendimento recente e remove motivos do histórico expirado',async t=>{
  let date='2026-11-23';const f=await fixture(t,{currentDate:()=>date});
  const a=await f.book();await f.admin.ok('/transfers',{appointment_ids:[a.id],slot_id:f.a2.slots[0].id,reason:'Motivo fictício de transferência que deve expirar'});
  const recent=await f.book(f.ubs2);
  // Keep a distinct, unexpired scheduled date while advancing the business date.
  const recentDate='2027-05-24';
  const agenda=Number(f.app.db.prepare("INSERT INTO agendas(lab_id,date,mode,start,end) VALUES(1,?,'arrival','07:00','11:00')").run(recentDate).lastInsertRowid);
  const slot=Number(f.app.db.prepare("INSERT INTO slots(agenda_id,time,capacity) VALUES(?,'07:00',20)").run(agenda).lastInsertRowid);
  f.app.db.prepare('UPDATE appointments SET slot_id=? WHERE id=?').run(slot,recent.id);
  date='2027-05-23';await f.admin.ok('/me');
  assert.equal(f.app.db.prepare('SELECT count(*) n FROM transfers WHERE appointment_id=?').get(a.id).n,0);
  assert.equal((await f.ubs2.ok(`/appointments/${recent.id}`)).date,recentDate);
  assert.equal(f.app.db.prepare('PRAGMA foreign_key_check').all().length,0);
});
test('Consulta dos últimos 6 meses inclui relatórios com mais de 93 dias e protege outras UBS',async t=>{
  const f=await fixture(t);const date=addMonths(f.today,-5);
  const agenda=Number(f.app.db.prepare("INSERT INTO agendas(lab_id,date,mode,start,end) VALUES(?,?,'arrival','07:00','11:00')").run(1,date).lastInsertRowid);
  const slot=Number(f.app.db.prepare("INSERT INTO slots(agenda_id,time,capacity) VALUES(?,'07:00',20)").run(agenda).lastInsertRowid);
  f.app.db.prepare("INSERT INTO appointments(code,patient_id,ubs_id,slot_id,status,created_at) VALUES('HIST-TESTE',1,4,?,'absent',?)").run(slot,new Date().toISOString());
  const from=reportRetention(f.today).earliest_date;
  assert.ok((await f.ubs1.ok(`/appointments?from=${from}&to=${f.today}`)).some(x=>x.code==='HIST-TESTE'));
  assert.equal((await f.ubs2.ok(`/appointments?from=${from}&to=${f.today}`)).length,0);
  assert.equal((await f.ubs1.request(`/appointments?from=${addMonths(f.today,-7)}&to=${f.today}`)).status,400);
});
test('Limpeza automática apaga atendimento, exames e motivos, preserva paciente e vínculo com UBS',async t=>{
  let date='2026-11-23';const f=await fixture(t,{currentDate:()=>date});
  const a=await f.book();await f.lab1.ok(`/appointments/${a.id}/arrival`,{});
  await f.lab1.ok(`/appointments/${a.id}/collection`,{collected_ids:[],note:'Motivo fictício que deve expirar'});
  await f.admin.ok('/attendance-certificates',{appointment_ids:[a.id]});
  // Patient also belongs to another UBS; that relationship must outlive the report.
  f.app.db.prepare('INSERT OR IGNORE INTO patient_units VALUES(?,?)').run(a.patient_id,f.ubs2.me.user.org_id);
  date='2027-05-22';assert.equal((await f.ubs1.ok(`/appointments/${a.id}`)).id,a.id);
  date='2027-05-23';await f.admin.ok('/me');
  assert.equal(f.app.db.prepare('SELECT count(*) n FROM appointments WHERE id=?').get(a.id).n,0);
  assert.equal(f.app.db.prepare('SELECT count(*) n FROM appointment_exams WHERE appointment_id=?').get(a.id).n,0);
  assert.equal(f.app.db.prepare("SELECT count(*) n FROM audit WHERE entity='appointment' AND entity_id=?").get(a.id).n,0);
  assert.equal((await f.ubs1.request(`/appointments/${a.id}`)).status,404);
  assert.equal((await f.admin.request('/attendance-certificates',{appointment_ids:[a.id]})).status,404);
  assert.equal(f.app.db.prepare('SELECT cpf FROM patients WHERE id=?').get(a.patient_id).cpf,a.cpf);
  assert.ok((await f.ubs1.ok('/patients?q=Paciente')).some(p=>p.id===a.patient_id));
  assert.ok((await f.ubs2.ok('/patients?q=Paciente')).some(p=>p.id===a.patient_id));
  const notice=(await f.admin.ok('/me')).retention;assert.equal(notice.months,6);assert.match(notice.message,/cadastro do paciente é preservado/);
});
test('Uma vaga por paciente; cancelamento libera capacidade',async t=>{const f=await fixture(t),a=await f.book();assert.equal(a.exams.length,2);const count=()=>f.app.db.prepare("SELECT count(*) n FROM appointments WHERE slot_id=? AND status!='cancelled'").get(f.a1.slots[0].id).n;assert.equal(count(),1);await f.ubs1.ok(`/appointments/${a.id}/cancel`,{reason:'Solicitado pelo paciente'});assert.equal(count(),0);assert.equal((await f.ubs1.request(`/appointments/${a.id}/cancel`,{reason:'Repetido'})).status,400);});
test('Disputa simultânea pela última vaga confirma apenas uma reserva',async t=>{const f=await fixture(t),slot=f.a1.slots[0].id;await f.lab1.ok(`/slots/${slot}`,{capacity:1});const p1=await f.patient(f.ubs1),p2=await f.patient(f.ubs2);const results=await Promise.all([f.ubs1.request('/appointments',{patient_id:p1.id,slot_id:slot,exam_ids:[1]}),f.ubs2.request('/appointments',{patient_id:p2.id,slot_id:slot,exam_ids:[1]})]);assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);assert.equal(f.app.db.prepare("SELECT count(*) n FROM appointments WHERE slot_id=? AND status!='cancelled'").get(slot).n,1);});
test('Isolamento entre instituições em consultas, relatórios e mutações',async t=>{const f=await fixture(t),a=await f.book();assert.ok((await f.ubs1.ok(`/appointments?from=${f.today}&to=${f.today}`)).some(x=>x.id===a.id));assert.equal((await f.ubs2.ok(`/appointments?from=${f.today}&to=${f.today}`)).length,0);for(const [actor,route,body] of [[f.ubs2,`/appointments/${a.id}`,undefined],[f.ubs2,`/appointments/${a.id}/cancel`,{reason:'Outra UBS'}],[f.lab2,`/appointments/${a.id}/arrival`,{}],[f.lab1,`/appointments/${a.id}/cancel`,{reason:'Tentativa'}],[f.ubs1,'/audit',undefined],[f.ubs1,'/users',undefined],[f.ubs2,'/appointments',{patient_id:a.patient_id,slot_id:a.slot_id,exam_ids:[1]}]])assert.equal((await actor.request(route,body)).status,403,route);assert.equal((await f.ubs2.ok('/patients?q=Paciente')).length,0);});
test('Chegada separada da coleta completa, parcial e não realizada',async t=>{const f=await fixture(t);for(const [collected,note,status] of [[[1],'Coleta interrompida','partial'],[[],'Paciente passou mal','not_collected'],[[1,2],'','complete']]){const a=await f.book();assert.equal((await f.lab1.request(`/appointments/${a.id}/collection`,{collected_ids:collected,note})).status,400);await f.lab1.ok(`/appointments/${a.id}/arrival`,{});assert.equal((await f.ubs1.request(`/appointments/${a.id}/cancel`,{reason:'Após chegada'})).status,400);await f.lab1.ok(`/appointments/${a.id}/collection`,{collected_ids:collected,note});const saved=await f.ubs1.ok(`/appointments/${a.id}`);assert.equal(saved.status,status);assert.ok(saved.arrived_at);assert.equal(saved.exams.filter(x=>x.collected).length,collected.length);}});
test('Encerramento exige coleta concluída e consolida faltas',async t=>{const f=await fixture(t),present=await f.book(),absent=await f.book();await f.lab1.ok(`/appointments/${present.id}/arrival`,{});assert.equal((await f.lab1.request(`/agendas/${f.a1.id}/close`,{})).status,400);await f.lab1.ok(`/appointments/${present.id}/collection`,{collected_ids:[],note:'Não foi possível coletar'});await f.lab1.ok(`/agendas/${f.a1.id}/close`,{});assert.equal((await f.ubs1.ok(`/appointments/${absent.id}`)).status,'absent');assert.equal((await f.ubs1.ok(`/appointments/${present.id}`)).status,'not_collected');});
test('Transferência em lote é atômica, tem prévia e preserva UBS e exames',async t=>{const f=await fixture(t),a=await f.book(),b=await f.book(f.ubs2),dest=f.a2.slots[0].id;await f.lab2.ok(`/slots/${dest}`,{capacity:1});const body={appointment_ids:[a.id,b.id],slot_id:dest,reason:'Manutenção no laboratório'};assert.equal((await f.admin.request('/transfers',body)).status,409);assert.equal((await f.ubs1.ok(`/appointments/${a.id}`)).slot_id,a.slot_id);assert.equal((await f.ubs2.ok(`/appointments/${b.id}`)).slot_id,b.slot_id);await f.lab2.ok(`/slots/${dest}`,{capacity:2});assert.equal((await f.admin.ok('/transfers/preview',body)).count,2);assert.equal((await f.ubs1.ok(`/appointments/${a.id}`)).slot_id,a.slot_id);await f.admin.ok('/transfers',body);const saved=await f.ubs1.ok(`/appointments/${a.id}`);assert.equal(saved.slot_id,dest);assert.equal(saved.ubs_id,a.ubs_id);assert.equal(saved.version,2);assert.equal(saved.transfers.length,1);assert.equal(saved.exams.length,2);assert.equal((await f.lab1.request(`/appointments/${a.id}`)).status,403);assert.equal((await f.lab2.ok(`/appointments/${a.id}`)).lab_id,2);});
test('Transferência rejeita presença, exames incompatíveis e perfil UBS',async t=>{const f=await fixture(t),a=await f.book(),body={appointment_ids:[a.id],slot_id:f.a2.slots[0].id,reason:'Mudança'};assert.equal((await f.ubs1.request('/transfers',body)).status,403);f.app.db.prepare('DELETE FROM lab_exams WHERE lab_id=2 AND exam_id=2').run();assert.equal((await f.admin.request('/transfers',body)).status,400);f.app.db.prepare('INSERT INTO lab_exams VALUES(2,2)').run();await f.lab1.ok(`/appointments/${a.id}/arrival`,{});assert.equal((await f.admin.request('/transfers',body)).status,400);});
test('Escala e padrões preservam reservas e limites',async t=>{const f=await fixture(t),a=await f.book(),week=monday(f.today);assert.equal((await f.admin.request('/weeks',{week,lab_ids:[1,2,3]})).status,400);assert.equal((await f.admin.request('/weeks',{week,lab_ids:[2]})).status,400);const before=f.app.db.prepare('SELECT capacity FROM slots WHERE id=?').get(a.slot_id).capacity;await f.lab1.ok('/templates',{lab_id:1,mode:'arrival',capacity:99,start:'07:00',end:'11:00',interval:10,per_slot:1,exam_ids:[1,2]});assert.equal(f.app.db.prepare('SELECT capacity FROM slots WHERE id=?').get(a.slot_id).capacity,before);assert.equal((await f.lab2.request(`/slots/${a.slot_id}`,{capacity:50})).status,403);await f.book();assert.equal((await f.lab1.request(`/slots/${a.slot_id}`,{capacity:1})).status,400);});
test('Validações de horário, CPF, exames e duplicidade são feitas no servidor',async t=>{const f=await fixture(t);assert.equal((await f.ubs1.request('/patients',{name:'Teste',cpf:'11111111111',birth:'1990-01-01'})).status,400);assert.equal((await f.admin.request('/templates',{lab_id:2,mode:'timed',capacity:30,start:'07:00',end:'08:00',interval:10,per_slot:1,exam_ids:[1]})).status,400);const a=await f.book();assert.equal((await f.ubs1.request('/appointments',{patient_id:a.patient_id,slot_id:f.a2.slots[0].id,exam_ids:[1]})).status,409);assert.equal((await f.ubs1.request('/appointments',{patient_id:a.patient_id,slot_id:a.slot_id,exam_ids:[]})).status,400);});
test('Autenticação, CSRF, auditoria e revogação de acesso',async t=>{const f=await fixture(t);assert.equal((await fetch(f.url+'/api/appointments')).status,401);assert.equal((await f.ubs1.request('/patients',{name:'Teste'},{'X-CSRF-Token':'errado'})).status,403);assert.equal((await f.ubs1.request('/login',{username:"' OR 1=1 --",password:'inválida'})).status,401);const a=await f.book();assert.ok((await f.admin.ok('/audit')).some(x=>x.action==='booked'&&x.entity_id===a.id));await f.admin.ok(`/users/${f.ubs2.me.user.id}/active`,{active:false});assert.equal((await f.ubs2.request('/me')).status,401);const login=await fetch(f.url+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'lab1',password:'Teste@12345'})});assert.match(login.headers.get('set-cookie'),/HttpOnly/);assert.match(login.headers.get('set-cookie'),/SameSite=Strict/);assert.match((await fetch(f.url+'/')).headers.get('content-security-policy'),/frame-ancestors 'none'/);});
test('Persistência após reinício e separação de demonstração e produção',()=>{const dir=mkdtempSync(path.join(os.tmpdir(),'agenda-test-')),dbPath=path.join(dir,'test.sqlite');try{let a=createApplication({dbPath,demo:true});a.db.prepare("UPDATE patients SET name='Persistência Fictícia' WHERE id=1").run();a.db.close();a=createApplication({dbPath,demo:true});assert.equal(a.db.prepare('SELECT name FROM patients WHERE id=1').get().name,'Persistência Fictícia');a.db.close();assert.throws(()=>createApplication({dbPath,demo:false}),/demonstração/);assert.throws(()=>createApplication({dbPath:':memory:',demo:false,adminPassword:'curta'}),/ADMIN_PASSWORD/);}finally{rmSync(dir,{recursive:true,force:true});}});
