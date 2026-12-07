import { queueInput, readInput } from '../../../lib/request-input';
import { requestHostAllowed, validateOrigin } from '../../../lib/request-origin';
import { getCurrentUser } from '../../server-session';
import { dayKey } from '../../../lib/queue';
import { mutateQueue, queueResponse } from '../../../lib/queue-store';
import { generateHistoryExport } from '../../../lib/history-export-job';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-cache', Vary: 'Cookie' };
function fail(e: unknown) { return Response.json({ error: e instanceof Error ? e.message : 'Falha inesperada.' }, { status: 400, headers: { 'Cache-Control': 'no-store' } }); }
export async function GET(request: Request) {
    try {
        if (!requestHostAllowed(request.headers)) return Response.json({ error: 'Origem não autorizada.' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
        const user = await getCurrentUser();
        if (!user) {
            const { sessionMember } = await import('../../../lib/local-auth');
            const pending = sessionMember(request.headers.get('cookie'), true);
            return Response.json({ login: true, tvPending: pending?.role === 'tv', kioskPending: pending?.role === 'kiosk' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
        }
        const params = new URL(request.url).searchParams;
        if (user.role === 'kiosk') {
            if (params.has('day') || params.has('export')) return Response.json({ error: 'Acesso restrito à emissão de senhas.' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
            return Response.json({ kiosk: true }, { headers: { 'Cache-Control': 'no-store' } });
        }
        if (params.get('export') === 'xlsx') {
            const day = params.get('day') || dayKey();
            return new Response(new Uint8Array(await generateHistoryExport(user.email, day, request.signal)), { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename=historico-' + day + '.xlsx', 'Cache-Control': 'no-store' } });
        }
        const snapshot = queueResponse(user, params.get('day'), request.headers.get('if-none-match'));
        const responseHeaders = { ...headers, ETag: snapshot.etag };
        if (!snapshot.data) return new Response(null, { status: 304, headers: responseHeaders });
        return Response.json(snapshot.data, { headers: responseHeaders });
    } catch (error) { return fail(error); }
}
export async function POST(request: Request) {
    try {
        validateOrigin(request, true);
        const user = await getCurrentUser();
        if (!user) throw Error('Entre na sua conta para acessar a unidade.');
        const body = await readInput(request, queueInput);
        return Response.json({ result: mutateQueue(user, body) }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) { return fail(error); }
}
