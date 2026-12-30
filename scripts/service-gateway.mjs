import http from 'node:http';
import { portalContent } from '../lib/portal-pages.ts';

const hopHeaders = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'x-guiche-lab-recovery'];
function forwardHeaders(headers) {
  const excluded = new Set([...hopHeaders, ...(headers.connection || '').split(',').map(x => x.trim().toLowerCase())]);
  return Object.fromEntries(Object.entries(headers).filter(([key]) => !excluded.has(key.toLowerCase())));
}
function requestHeaders(headers, laboratory, pathname) {
  const result = forwardHeaders(headers);
  const expected = laboratory ? 'agenda_session=' : 'guiche_session=';
  const session = result.cookie?.split(';').map(c => c.trim()).find(c => c.startsWith(expected));
  if (session && (laboratory || pathname.startsWith('/api/'))) result.cookie = session;
  else delete result.cookie;
  return result;
}

function responseHeaders(headers, laboratory) {
  const result = forwardHeaders(headers);
  const foreign = laboratory ? 'guiche_session' : 'agenda_session';
  if (result['set-cookie']) {
    const cookies = result['set-cookie'].filter(c => c.split('=', 1)[0].trim() !== foreign);
    if (cookies.length) result['set-cookie'] = cookies;
    else delete result['set-cookie'];
  }
  return result;
}

export function createServiceGateway({ guichePort, labPort, timeoutMs = 15000 }) {
  for (const port of [guichePort, labPort]) if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Porta interna inválida.');
  const gateway = http.createServer((req, res) => {
    let url;
    try { if (!req.url.startsWith('/') || req.url.startsWith('//')) throw Error(); url = new URL(req.url, 'http://localhost'); }
    catch { res.writeHead(400); res.end('Endereço inválido.'); return; }
    const { pathname } = url;
    // Keep the public entrance available while Next is restarting.
    if ((req.method === 'GET' || req.method === 'HEAD') && (pathname === '/' || pathname === '/pedidos')) {
      if (pathname === '/' && url.searchParams.get('panel') === 'tv') {
        res.writeHead(307, {Location: '/guiche' + url.search, 'Cache-Control': 'no-store'});
        res.end(); return;
      }
      try {
        const page = portalContent(pathname === '/' ? 'index' : 'pedidos', req.headers['if-none-match']);
        res.writeHead(page.status, page.headers);
        res.end(req.method === 'HEAD' ? null : page.body);
        return;
      } catch { /* Next remains a fallback if the static file cannot be read. */ }
    }
    const laboratory = pathname === '/lab' || pathname.startsWith('/lab/');
    if (pathname === '/lab/api/internal' || pathname.startsWith('/lab/api/internal/')) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('Página não encontrada.'); return;
    }
    const upstream = http.request({ hostname: '127.0.0.1', port: laboratory ? labPort : guichePort, method: req.method, path: req.url, headers: requestHeaders(req.headers, laboratory, pathname) }, response => {
      res.writeHead(response.statusCode, responseHeaders(response.headers, laboratory));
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
