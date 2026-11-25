import {test} from 'node:test';
import assert from 'node:assert/strict';
import {emptyState,mutate,type Member} from '../lib/queue.ts';
const r:Member={email:'r',name:'Recepção',role:'reception',location:''};
const o:Member={email:'o',name:'Atendente',role:'AC',location:'Guichê 1'};
const tv:Member={email:'t',name:'TV',role:'tv',location:''};
const now=Date.parse('2026-11-25T15:00:00Z');
function fixture(){const s=emptyState();mutate(s,r,{action:'create',name:'Ana',service:'AC'},now);mutate(s,o,{action:'call'},now);mutate(s,tv,{action:'claimAnnouncement',lease:'tv'},now);return s;}
test('aba antiga não altera atendimento de outro dia',()=>{for(const action of ['edit','start','transfer','cancelled','absent','recall','finish','left']){const s=fixture();const before=JSON.stringify(s);assert.throws(()=>mutate(s,r,{action,id:s.patients[0].id,name:'Novo nome',service:'ED'},now+86400000),/outro dia/);assert.equal(JSON.stringify(s),before);}});
test('retorno de ausente limpa horários mas mantém senha e movimentações',()=>{const s=fixture(),p=s.patients[0];mutate(s,o,{action:'start',id:p.id},now+1000);mutate(s,o,{action:'absent',id:p.id},now+2000);mutate(s,r,{action:'return',id:p.id},now+3000);for(const key of ['called','announced','started','closed','owner','calledByName','calledByUsername'] as const)assert.equal(p[key],undefined,key);assert.equal(p.code,'AC-001');assert.ok(p.events.some(e=>e.text==='Atendimento iniciado.'));});
test('recepção pode corrigir prioridade de nome com uma letra vindo do tablet',()=>{const s=emptyState();mutate(s,{...r,role:'kiosk'},{action:'kioskCheckIn',name:'A',service:'AC',requestId:crypto.randomUUID()},now);mutate(s,r,{action:'edit',id:s.patients[0].id,name:'A',priority:true},now);assert.equal(s.patients[0].priority,true);});
