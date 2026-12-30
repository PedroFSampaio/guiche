import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

// Public pages contain no authentication logic. Each system owns its sessions.
const pages = new Map<string, {html: string; etag: string}>();
export function portalContent(name: 'index' | 'pedidos', validator?: string | null) {
    let page = pages.get(name);
    if (!page) {
        const html = readFileSync(path.join(process.cwd(), 'public', 'portal', name + '.html'), 'utf8');
        const etag = '"' + createHash('sha256').update(html).digest('hex') + '"';
        page = {html, etag};
        pages.set(name, page);
    }
    const {html, etag} = page;
    const unchanged = validator?.split(',').some(v => v.trim().replace(/^W\//, '') === etag || v.trim() === '*');
    return {body: unchanged ? null : html, status: unchanged ? 304 : 200, headers: {
        ETag: etag,
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
    } };
}
export function portalPage(name: 'index' | 'pedidos', request?: Request) {
    const {body,status,headers} = portalContent(name, request?.headers.get('if-none-match'));
    return new Response(body, {status, headers});
}
