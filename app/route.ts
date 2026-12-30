import { portalPage } from '../lib/portal-pages';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(request: Request) {
    const url = new URL(request.url);
    // Existing TV bookmarks keep opening the panel after the home page becomes the hub.
    if (url.searchParams.get('panel') === 'tv')
        return new Response(null, { status: 307, headers: { Location: '/guiche' + url.search, 'Cache-Control': 'no-store' } });
    return portalPage('index', request);
}
