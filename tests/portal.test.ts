import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {portalPage} from '../lib/portal-pages.ts';
import {queuePollInterval} from '../lib/queue-poll.ts';

test('apenas login confirmado reduz consultas, incluindo a transição para dispositivo pendente', () => {
  assert.equal(queuePollInterval({login:true}), 30000);
  for (const state of [{}, {login:true,tvPending:true}, {login:true,kioskPending:true}, {kiosk:true}, {me:{role:'admin'}}, {me:{role:'tv'}}])
    assert.equal(queuePollInterval(state), 2000);
});

test('hub contém telas e destinos estáticos corretos, ícones próprios e nenhum campo de credencial',async()=>{
 const response=portalPage('index'),html=await response.text(),markup=html.split('<script>')[0];
 assert.match(response.headers.get('content-type')!,/text\/html/);
 for(const destination of ['/guiche','/lab/','/pedidos'])assert.ok(markup.includes('href="'+destination+'"'),destination);
 for(const name of ['Guichê','Laboratório','Pedidos'])assert.ok(markup.includes('<h2>'+name+'</h2>'));
 assert.equal((markup.match(/<article id="sistema-/g)||[]).length,3);
 assert.equal((markup.match(/data:image\/jpeg;base64,/g)||[]).length,2);
 const icons=[...markup.matchAll(/class="app-icon" aria-hidden="true"><img src="([^"]+)"/g)].map(m=>m[1]);
 assert.ok(icons.length>=3);assert.equal(new Set(icons).size,3);
 assert.doesNotMatch(markup,/<input\b|<iframe\b/);
 assert.doesNotMatch(markup,/Clique em Entrar na prévia|Tela real de login<\/div>|class="login-bar"|class="preview-caption"/);
 assert.match(html,/new URL\(s.login,location.href\)/);
 assert.equal(response.headers.get('set-cookie'),null);
});

test('Pedidos fica reservado com retorno ao portal e sem reutilizar login de outro sistema',async()=>{
 const html=await portalPage('pedidos').text();
 assert.match(html,/<h1>Pedidos<\/h1>/);assert.match(html,/Em breve/);assert.match(html,/href="\/"/);
 assert.doesNotMatch(html,/<input\b|<form\b|\/api\/auth|guiche_session|agenda_session/);
});

test('atalho novo da TV abre o Guichê, mantendo as chamadas fora do portal',()=>{
 const source=readFileSync('app/guiche/page.tsx','utf8');
 assert.match(source,/window.open\('\/guiche\?panel=tv'/);
 assert.doesNotMatch(source,/window.open\('\/\?panel=tv'/);
});
