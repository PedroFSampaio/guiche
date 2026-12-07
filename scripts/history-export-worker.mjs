// One short-lived process per export: compression cannot block the queue server,
// and its heap/native buffers are reclaimed when the process exits.
import {DatabaseSync} from 'node:sqlite';
import {historyWorkbook} from '../lib/history-export.ts';
import {RETENTION_MS} from '../lib/retention.ts';
import {SERVICES} from '../lib/queue.ts';
process.once('disconnect',()=>process.exit(0));
process.once('message',({file,member,day})=>{
 let db;
 try{
  db=new DatabaseSync(file,{readOnly:true});db.exec('PRAGMA busy_timeout=10000;BEGIN');
  const root=db.prepare("SELECT data FROM unit_state WHERE id='unit'").get();
  const meta=root?JSON.parse(String(root.data)):null,me=meta?.members?.find(m=>m.email===member);
  if(!me)throw Error('Seu acesso não está autorizado.');
  if(me.role!=='admin'&&!Object.hasOwn(SERVICES,me.role))throw Error('Este perfil não pode exportar o histórico.');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day))throw Error('Data inválida.');
  const service=me.role==='admin'?null:me.role;
  const patients=db.prepare(`SELECT data FROM unit_state WHERE id GLOB 'p:*' AND json_extract(data,'$.day')=?
   ${service?"AND json_extract(data,'$.service')=?":''} AND json_extract(data,'$.created')>? ORDER BY json_extract(data,'$.created'),id`).all(day,...(service?[service]:[]),Date.now()-RETENTION_MS).map(row=>JSON.parse(String(row.data)));
  // Complete the read snapshot before compression; unrelated writers can proceed.
  db.exec('COMMIT');db.close();db=null;
  const bytes=historyWorkbook({members:meta.members,counters:meta.counters??{},patients,announcements:[]},me,day);
  process.send({bytes},()=>process.exit(0));
 }catch(error){if(db)try{db.close();}catch{}process.send({error:error.message},()=>process.exit(0));}
});
