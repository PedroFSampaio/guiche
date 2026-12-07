import {test,mock} from 'node:test';
import assert from 'node:assert/strict';
import {sqlite} from '../lib/local-env.ts';
import {mutateQueue,clearQueueCaches} from '../lib/queue-store.ts';
import {emptyState,mutate,type State,type Member,type QueueAction} from '../lib/queue.ts';
test('consultas direcionadas preservam todas as transições do motor de atendimento',()=>{
 const admin:Member={email:'a',name:'Gestão',role:'admin',location:'Sala'},r:Member={email:'r',name:'Recepção',role:'reception',location:''},o:Member={email:'o',name:'Operador',role:'AC',location:'Sala AC'},rm:Member={email:'rm',name:'Operador RM',role:'RM',location:'Sala RM'},tv:Member={email:'tv',name:'TV',role:'tv',location:''},k:Member={email:'k',name:'Tablet',role:'kiosk',location:''};
 let state:State={...emptyState(),members:[admin,r,o,rm,tv,k]},time=Date.now(),sequence=1;
 clearQueueCaches();sqlite.exec('DELETE FROM unit_state');sqlite.prepare('INSERT INTO unit_state(id,data) VALUES (?,?)').run('unit',JSON.stringify({members:state.members,counters:{}}));
 const rng=mock.method(globalThis.crypto,'randomUUID',()=>`00000000-0000-4000-8000-${String(sequence++).padStart(12,'0')}` as `${string}-${string}-${string}-${string}-${string}`);
 const normalize=(s:State)=>JSON.parse(JSON.stringify({...s,patients:[...s.patients].sort((a,b)=>a.id.localeCompare(b.id)),announcements:[...s.announcements].sort((a,b)=>a.id.localeCompare(b.id))}));
 const saved=():State=>{const meta=JSON.parse(String(sqlite.prepare("SELECT data FROM unit_state WHERE id='unit'").get()!.data));return {members:meta.members,counters:meta.counters,patients:sqlite.prepare("SELECT data FROM unit_state WHERE id GLOB 'p:*'").all().map(row=>JSON.parse(String(row.data))),announcements:sqlite.prepare("SELECT data FROM unit_state WHERE id GLOB 'a:*'").all().map(row=>JSON.parse(String(row.data)))};};
 const step=(actor:Member,body:QueueAction,advance=1,expectFailure=false)=>{
  time+=advance;const copy=structuredClone(state),start=sequence;let result:unknown,failure:unknown;
  try{result=mutate(copy,actor,body,time);}catch(e){failure=e;}
  sequence=start;
  if(failure){assert.ok(expectFailure,(failure as Error).message);assert.throws(()=>mutateQueue(actor,body,time),{message:(failure as Error).message});}
  else{assert.equal(expectFailure,false);assert.deepEqual(mutateQueue(actor,body,time),result);state=copy;}
  assert.deepEqual(normalize(saved()),normalize(state),body.action);return result;
 };
 const patient=(name:string)=>state.patients.find(p=>p.name===name)!.id;
 const announce=()=>{const a=step(tv,{action:'claimAnnouncement',lease:'tv-1'}) as {id:string};step(tv,{action:'claimAnnouncement',lease:'tv-2'});step(tv,{action:'claimAnnouncement',lease:'tv-1'});step(tv,{action:'finishAnnouncement',id:a.id,lease:'tv-1'},7000);};
 try{
  step(k,{action:'kioskCheckIn',name:'Tablet',service:'AC',requestId:'receipt'});step(k,{action:'kioskCheckIn',name:'Tablet',service:'AC',requestId:'receipt'});
  step(r,{action:'create',name:'Prioritário',service:'AC',priority:true,next:['RM']});step(r,{action:'edit',id:patient('Tablet'),name:'Tablet',priority:false});
  step(r,{action:'create',name:'Outro setor',service:'RM'});step(o,{action:'call'});announce();step(o,{action:'recall',id:patient('Prioritário')});announce();step(o,{action:'start',id:patient('Prioritário')});step(o,{action:'finish',id:patient('Prioritário')});
  step(rm,{action:'call'});announce();step(rm,{action:'absent',id:patient('Prioritário')});step(r,{action:'return',id:patient('Prioritário')});step(r,{action:'transfer',id:patient('Prioritário'),service:'ED'});
  step(o,{action:'call'});announce();step(o,{action:'start',id:patient('Tablet')});step(o,{action:'finish',id:patient('Tablet')});
  step(r,{action:'transfer',id:patient('Outro setor'),service:'AC'});step(r,{action:'cancelled',id:patient('Outro setor')});
  for(let i=0;i<5;i++)step(r,{action:'create',name:'Paciente '+i,service:'AC'});
  step(o,{action:'call'});announce();step(o,{action:'call'},1,true);step(o,{action:'call',acknowledge:true});announce();step(o,{action:'call',acknowledge:true});announce();step(o,{action:'call',acknowledge:true});announce();
  step(r,{action:'left',id:patient('Paciente 4')});step(rm,{action:'edit',id:patient('Paciente 3'),name:'Proibido'},1,true);
  step(admin,{action:'call',service:'ED',location:'Sala admin'});announce();step(admin,{action:'start',id:patient('Prioritário')});step(admin,{action:'finish',id:patient('Prioritário')});
  step(r,{action:'create',name:'Lease',service:'AC'});step(o,{action:'call',acknowledge:true});
  step(tv,{action:'claimAnnouncement',lease:'abandonada'});step(tv,{action:'claimAnnouncement',lease:'recuperação'},45001);
 }finally{rng.mock.restore();}
});
