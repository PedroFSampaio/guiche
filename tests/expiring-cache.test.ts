import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ExpiringCache} from '../lib/expiring-cache.ts';
test('cache descarta vencidos, respeita orçamento e remove os menos usados gradualmente',()=>{
 const cache=new ExpiringCache<string>(3,10);
 cache.set('a','A',100,4,0);cache.set('b','B',100,4,0);assert.equal(cache.get('a',1),'A');
 cache.set('c','C',100,4,1);assert.equal(cache.get('b',1),undefined);assert.equal(cache.get('a',1),'A');assert.equal(cache.get('c',1),'C');
 cache.set('huge','Não reter',100,11,1);assert.equal(cache.get('huge',1),undefined);
 assert.deepEqual(cache.stats(1),{entries:2,weight:8});cache.purge(100);assert.deepEqual(cache.stats(100),{entries:0,weight:0});
 for(let day=0;day<30;day++)cache.set('day'+day,'Fixture',day*86400000+60000,4,day*86400000);
 assert.deepEqual(cache.stats(29*86400000),{entries:1,weight:4});
});
