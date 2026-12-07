import http from 'node:http';

const hopHeaders = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'x-guiche-lab-recovery'];
function forwardHeaders(headers) {
  const excluded = new Set([...hopHeaders, ...(headers.connection || '').split(',').map(x => x.trim().toLowerCase())]);
  return Object.fromEntries(Object.entries(headers).filter(([key]) => !excluded.has(key.toLowerCase())));
}
export function createServiceGateway({ guichePort, labPort, timeoutMs = 15000 }) {
  for (const port of [guichePort, labPort]) if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Porta interna inválida.');
  const gateway = http.createServer((req, res) => {
    let pathname;
    try { if (!req.url.startsWith('/') || req.url.startsWith('//')) throw Error(); pathname = new URL(req.url, 'http://localhost').pathname; }
    catch { res.writeHead(400); res.end('Endereço inválido.'); return; }
    const laboratory = pathname === '/lab' || pathname.startsWith('/lab/');
    if (pathname === '/lab/api/internal' || pathname.startsWith('/lab/api/internal/')) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('Página não encontrada.'); return;
    }
    const upstream = http.request({ hostname: '127.0.0.1', port: laboratory ? labPort : guichePort, method: req.method, path: req.url, headers: forwardHeaders(req.headers) }, response => {
      res.writeHead(response.statusCode, forwardHeaders(response.headers));
      response.on('error', () => res.destroy()); response.pipe(res);
    });
    const historyExport = !laboratory && req.method === 'GET' && pathname === '/api/queue' && new URL(req.url,'http://localhost').searchParams.get('export') === 'xlsx';
    upstream.setTimeout(historyExport ? Math.max(timeoutMs,300000) : timeoutMs, () => upstream.destroy(new Error('Timeout')));
    upstream.on('error', () => {
      if (res.headersSent) { res.destroy(); return; }
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(laboratory ? 'Laboratório temporariamente indisponível.' : 'Guichê temporariamente indisponível.');
    });
    req.on('aborted', () => upstream.destroy());
    res.on('close', () => { if (!res.writableFinished) upstream.destroy(); });
    req.pipe(upstream);
  });
  gateway.requestTimeout = 20000; gateway.headersTimeout = 10000;
  return gateway;
}
