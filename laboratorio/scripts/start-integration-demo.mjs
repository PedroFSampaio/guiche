import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApplication } from '../server.mjs';
import { createTestGateway } from './integration-gateway.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const port = Number(process.env.TEST_PORT || 4310);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('TEST_PORT deve ficar entre 1024 e 65535.');
const dbPath = path.join(root, 'data', 'integracao-demo.sqlite');
const app = createApplication({ demo: true, dbPath, basePath: '/lab', secureCookies: false });
if (app.db.prepare("SELECT value FROM meta WHERE key='demo'").get()?.value !== '1') {
  app.db.close();
  throw new Error('O teste exige um banco de demonstração. O banco encontrado foi preservado.');
}
const listen = (server, targetPort) => new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(targetPort, '127.0.0.1', () => { server.removeListener('error', reject); resolve(); });
});
let gateway;
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  if (gateway?.listening) await new Promise(resolve => gateway.close(resolve));
  await app.close();
}
try {
  await listen(app.server, 0);
  gateway = createTestGateway({ labTarget: `http://127.0.0.1:${app.server.address().port}`, guicheTarget: process.env.GUICHE_TEST_TARGET || null });
  await listen(gateway, port);
  console.log(`\nTeste local: http://127.0.0.1:${port}/lab/`);
  console.log('Gestão: admin | UBS: ubs1 | Laboratório: lab1');
  console.log('Senha de demonstração: Teste@12345');
  console.log(`Banco de testes: ${dbPath}`);
  console.log(process.env.GUICHE_TEST_TARGET ? 'Raiz encaminhada ao Guichê LOCAL configurado.' : 'A raiz mostra uma página de teste; o Guichê real não está conectado.');
  console.log('Mantenha esta janela aberta. Ctrl+C encerra sem apagar os dados.\n');
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stop().catch(error => { console.error(error.message); process.exitCode = 1; }); });
} catch (error) {
  await stop();
  console.error(error.code === 'EADDRINUSE' ? `A porta ${port} já está em uso. O teste não foi iniciado novamente.` : error.message);
  process.exitCode = 1;
}
