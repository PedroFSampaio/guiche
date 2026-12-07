import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createApplication} from '../../laboratorio/server.mjs';
test('listagem em lotes mantém campos, exames, transferências e restrições de UBS além de 400 registros',async t=>{
 const date='2026-12-07',app=createApplication({dbPath:':memory:',demo:false,adminPassword:'SenhaFicticiaAuditoria2026!',basePath:'/lab',currentDate:()=>date}),db=app.db;
 t.after(()=>app.close());
 db.exec("INSERT INTO orgs(id,name,type,address) VALUES (1,'Laboratório fictício A','lab',''),(2,'Laboratório fictício B','lab',''),(3,'UBS fictícia A','ubs',''),(4,'UBS fictícia B','ubs','')");
 db.prepare("INSERT INTO agendas(id,lab_id,date,mode,start,end) VALUES (1,1,?,'arrival','07:00','11:00'),(2,2,?,'arrival','07:00','11:00')").run(date,date);
 db.exec("INSERT INTO slots(id,agenda_id,time,capacity) VALUES (1,1,'07:00',1000),(2,2,'07:00',1000)");
 const hash=db.prepare('SELECT password FROM users WHERE id=1').get().password;
 db.prepare("INSERT INTO users(name,username,password,role,org_id) VALUES ('UBS fictícia','ubs-fixture',?,'ubs',3)").run(hash);
 db.exec('BEGIN');
 const patient=db.prepare("INSERT INTO patients(id,name,cpf,birth,created_org) VALUES (?,?,?,'1990-01-01',?)"),appointment=db.prepare('INSERT INTO appointments(id,code,patient_id,ubs_id,slot_id,created_at) VALUES (?,?,?,?,?,?)');
 for(let i=1;i<=805;i++){
  const ubs=i%2?3:4,slot=i%3?1:2;patient.run(i,'Pessoa fictícia '+i,String(i).padStart(11,'0'),ubs);appointment.run(i,'FICTICIO-'+i,i,ubs,slot,date+'T12:00:00Z');
  db.prepare('INSERT INTO appointment_exams VALUES (?,1,0)').run(i);
  if(i%2)db.prepare('INSERT INTO appointment_exams VALUES (?,2,1)').run(i);
  if(i%3===0)db.prepare("INSERT INTO transfers(appointment_id,from_slot,to_slot,reason,user_id,created_at) VALUES (?,1,2,'Motivo fictício',1,?)").run(i,date+'T13:00:00Z');
 }db.exec('COMMIT');
 app.server.listen(0,'127.0.0.1');await once(app.server,'listening');const base=`http://127.0.0.1:${app.server.address().port}/lab`;
 const query=`SELECT ap.*,p.name patient_name,p.cpf,p.birth,p.phone,a.date,a.mode,a.start,a.end,a.closed,a.id agenda_id,a.lab_id,s.time,l.name lab_name,l.address lab_address,u.name ubs_name FROM appointments ap JOIN patients p ON p.id=ap.patient_id JOIN slots s ON s.id=ap.slot_id JOIN agendas a ON a.id=s.agenda_id JOIN orgs l ON l.id=a.lab_id JOIN orgs u ON u.id=ap.ubs_id`;
 // Previous per-record queries define the unchanged response contract for this regression.
 const expected=ubs=>db.prepare(query+(ubs?' WHERE ap.ubs_id=?':'')+' ORDER BY a.date,s.time,p.name').all(...(ubs?[ubs]:[])).map(row=>({...row,expires_on:'2027-06-07',exams:db.prepare('SELECT e.*,ae.collected FROM appointment_exams ae JOIN exams e ON e.id=ae.exam_id WHERE ae.appointment_id=? ORDER BY e.name').all(row.id),transfers:db.prepare('SELECT t.id,t.reason,t.created_at,a.date old_date,l.name old_lab FROM transfers t JOIN slots s ON s.id=t.from_slot JOIN agendas a ON a.id=s.agenda_id JOIN orgs l ON l.id=a.lab_id WHERE t.appointment_id=? ORDER BY t.id').all(row.id)}));
 for(const [username,ubs] of [['admin',null],['ubs-fixture',3]]){
  const login=await fetch(base+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username,password:'SenhaFicticiaAuditoria2026!'})});assert.equal(login.status,200);await login.text();
  const r=await fetch(base+'/api/appointments?from='+date+'&to='+date,{headers:{cookie:login.headers.get('set-cookie').split(';')[0]}});assert.equal(r.status,200);assert.deepEqual(await r.json(),JSON.parse(JSON.stringify(expected(ubs))));
 }
});
