import { z } from 'zod';
import { sessionMember, verifyAdministratorPassword } from '../../../lib/local-auth';
import { readInput } from '../../../lib/request-input';
import { requestHostAllowed, validateOrigin } from '../../../lib/request-origin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };
const input = z.object({
    id: z.number().int().positive(), currentPassword: z.string().min(1).max(128),
    password: z.string().min(12).max(200), confirmPassword: z.string().min(12).max(200),
}).strict();

async function handle(request: Request) {
    if (!requestHostAllowed(request.headers)) return Response.json({ error: 'Origem não autorizada.' }, { status: 403, headers });
    const actor = sessionMember(request.headers.get('cookie'));
    if (!actor) return Response.json({ error: 'Entre na sua conta do Guichê.' }, { status: 401, headers });
    if (actor.role !== 'admin') return Response.json({ error: 'Acesso restrito à administração do Guichê.' }, { status: 403, headers });
    const secret = process.env.GUICHE_LAB_RECOVERY_SECRET;
    const port = Number(process.env.GUICHE_LAB_INTERNAL_PORT);
    if (!secret || secret.length < 64 || !Number.isInteger(port) || port < 1 || port > 65535)
        return Response.json({ available: false, error: 'A recuperação fica disponível quando Guichê e laboratório são iniciados juntos.' }, { status: 503, headers });
    try {
        let body;
        if (request.method === 'POST') {
            validateOrigin(request, true);
            const values = await readInput(request, input);
            if (values.password !== values.confirmPassword) throw Error('As novas senhas do laboratório não coincidem.');
            if (values.password !== values.password.trim()) throw Error('A nova senha não pode conter espaços nas extremidades.');
            verifyAdministratorPassword(actor, values.currentPassword);
            body = { id: values.id, password: values.password, guicheActor: { memberId: actor.email, name: actor.name, username: actor.username || actor.email } };
        }
        const response = await fetch(`http://127.0.0.1:${port}/lab/api/internal/admin-recovery`, {
            method: request.method, signal: AbortSignal.timeout(10000), cache: 'no-store',
            headers: { 'X-Guiche-Lab-Recovery': secret, ...(body ? { 'Content-Type': 'application/json' } : {}) },
            body: body ? JSON.stringify(body) : undefined,
        });
        const data = await response.json();
        return Response.json(data, { status: response.status, headers });
    } catch (error) {
        const message = error instanceof Error && error.name === 'Error' ? error.message : 'Não foi possível conectar ao laboratório. Tente novamente.';
        return Response.json({ error: message }, { status: 400, headers });
    }
}
export const GET = handle;
export const POST = handle;
