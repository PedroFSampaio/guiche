import {test} from 'node:test';
import assert from 'node:assert/strict';
test('cache libera respostas vencidas sem depender de novas consultas',async t=>{
 const now=Date.parse('2026-12-07T15:00:00Z');t.mock.timers.enable({apis:['Date','setInterval'],now});
 const {sqlite}=await import('../lib/local-env.ts');
 const {queueSnapshot,queueCacheStats,clearQueueCaches}=await import('../lib/queue-store.ts');
 clearQueueCaches();sqlite.prepare('INSERT INTO unit_state(id,data) VALUES (?,?)').run('unit',JSON.stringify({members:[{email:'a',name:'Gestão',role:'admin',location:''}],counters:{}}));
 queueSnapshot({email:'a'},null,now);
 // A past diagnostic clock observes the map without purging its real expiry.
 assert.equal(queueCacheStats(-Infinity).payloads.entries,1);
 t.mock.timers.tick(59999);assert.equal(queueCacheStats(-Infinity).payloads.entries,1);
 t.mock.timers.tick(1);assert.equal(queueCacheStats(-Infinity).payloads.entries,0);
 sqlite.close();
});
