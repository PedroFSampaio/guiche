import http from 'node:http';

function localTarget(value) {
  if (!value) return null;
  const target = new URL(value);
  if (target.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)
      || target.username || target.password || target.pathname !== '/' || target.search || target.hash)
    throw new Error('O teste aceita apenas serviços HTTP locais, como http://127.0.0.1:5173.');
  return target;
}

const page = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Teste local da integração</title><body><main><h1>Teste local da integração</h1><p>O Guichê em uso continua no endereço habitual. Esta página local não está conectada ao Guichê.</p><p><a href="/lab/">Abrir Agenda Municipal de demonstração</a></p><p>Use apenas dados fictícios. As alterações feitas aqui ficam no banco local de testes.</p></main></body></html>`;
const hopHeaders = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade']);
function forwardedHeaders(headers) {
  const excluded = new Set([...hopHeaders, ...(headers.connection || '').split(',').map(x => x.trim().toLowerCase())]);
  return Object.fromEntries(Object.entries(headers).filter(([key]) => !excluded.has(key.toLowerCase())));
}

// Only a local simulator. The public HTTPS proxy will be configured separately.
export function createTestGateway({ labTarget, guicheTarget = null }) {
  const lab = localTarget(labTarget), guiche = localTarget(guicheTarget);
  if (!lab) throw new Error('Informe o serviço local do laboratório.');
  const server = http.createServer((req, res) => {
    let pathname;
    try { pathname = new URL(req.url, 'http://localhost').pathname; }
    catch { res.writeHead(400); res.end('Endereço inválido.'); return; }
    const isLab = pathname === '/lab' || pathname.startsWith('/lab/');
    const target = isLab ? lab : guiche;
    if (!target) {
      const home = pathname === '/' && ['GET', 'HEAD'].includes(req.method);
      res.writeHead(home ? 200 : 404, { 'Content-Type': home ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(req.method === 'HEAD' ? '' : home ? page : 'Página não encontrada neste teste local.');
      return;
    }
    const upstream = http.request({ hostname: target.hostname.replace(/^\[|\]$/g, ''), port: target.port || 80, path: req.url, method: req.method, headers: forwardedHeaders(req.headers) }, response => {
      res.writeHead(response.statusCode, forwardedHeaders(response.headers));
      response.on('error', () => res.destroy());
      response.pipe(res);
    });
    upstream.setTimeout(15000, () => upstream.destroy(new Error('Timeout')));
    upstream.on('error', () => {
      if (res.headersSent) { res.destroy(); return; }
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('O serviço local solicitado está indisponível.');
    });
    req.on('aborted', () => upstream.destroy());
    res.on('close', () => { if (!res.writableFinished) upstream.destroy(); });
    req.pipe(upstream);
  });
  server.requestTimeout = 20000;
  server.headersTimeout = 10000;
  return server;
}
