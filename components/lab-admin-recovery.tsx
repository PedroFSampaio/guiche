"use client";
import { useState, type FormEvent } from 'react';

type Administrator = { id: number; name: string; username: string; active: boolean };
type RecoveryReply = { administrators?: Administrator[]; username?: string; error?: string };

export function LabAdminRecovery() {
    const [open, setOpen] = useState(false);
    const [administrators, setAdministrators] = useState<Administrator[] | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');

    async function load() {
        setOpen(true); setBusy(true); setError('');
        try {
            const response = await fetch('/api/lab-admin', { cache: 'no-store', signal: AbortSignal.timeout(15000) });
            const data = await response.json() as RecoveryReply;
            if (!response.ok) throw Error(data.error || 'Não foi possível consultar o laboratório.');
            setAdministrators(data.administrators || []);
        } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível consultar o laboratório.'); }
        finally { setBusy(false); }
    }

    async function recover(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy) return;
        const form = event.currentTarget;
        const values = new FormData(form);
        setError(''); setNotice('');
        if (values.get('password') !== values.get('confirmPassword')) {
            setError('As novas senhas do laboratório não coincidem.'); return;
        }
        setBusy(true);
        try {
            const response = await fetch('/api/lab-admin', {
                method: 'POST', signal: AbortSignal.timeout(15000), headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: Number(values.get('id')), currentPassword: values.get('currentPassword'), password: values.get('password'), confirmPassword: values.get('confirmPassword') }),
            });
            const data = await response.json() as RecoveryReply;
            if (!response.ok) throw Error(data.error || 'Não foi possível recuperar o acesso.');
            form.reset();
            setNotice(`Acesso recuperado. Entre no laboratório com o usuário ${data.username} e a nova senha definida. As sessões anteriores dessa conta foram encerradas.`);
        } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível recuperar o acesso.'); }
        finally { setBusy(false); }
    }

    return <section className="card lab-admin-recovery">
        <h2>Administração do laboratório</h2>
        <p>Recupere o acesso de um administrador do laboratório confirmando a senha da sua conta do Guichê.</p>
        {!open ? <button className="secondary" onClick={() => void load()}>Recuperar acesso do laboratório</button> : <>
            {error && <p className="error" role="alert">{error}</p>}
            {notice && <div className="notice" role="status"><p>{notice}</p><a href="/lab/" target="_blank" rel="noopener noreferrer">Abrir login do laboratório</a></div>}
            {busy && !administrators && <p role="status">Consultando administradores…</p>}
            {!busy && !administrators && <button className="secondary" onClick={() => void load()}>Tentar novamente</button>}
            {administrators && (administrators.length ? <form onSubmit={recover}>
                <fieldset disabled={busy}>
                    <label>Administrador do laboratório<select name="id" required defaultValue=""><option value="" disabled>Selecione o acesso que deseja recuperar</option>{administrators.map(admin => <option value={admin.id} key={admin.id}>{admin.name} · {admin.username}{admin.active ? '' : ' · desativado'}</option>)}</select></label>
                    <label>Sua senha atual do Guichê<input name="currentPassword" type="password" required maxLength={128} autoComplete="current-password"/></label>
                    <label>Nova senha do laboratório<input name="password" type="password" required minLength={12} maxLength={200} autoComplete="new-password"/></label>
                    <label>Confirme a nova senha do laboratório<input name="confirmPassword" type="password" required minLength={12} maxLength={200} autoComplete="new-password"/></label>
                    <p>A nova senha deve ter pelo menos 12 caracteres. O acesso escolhido será reativado e suas sessões antigas serão encerradas.</p>
                    <button className="primary">{busy ? 'Recuperando acesso…' : 'Redefinir acesso do laboratório'}</button>
                </fieldset>
            </form> : <p>O laboratório ainda não tem administrador cadastrado. <a href="/lab/" target="_blank" rel="noopener noreferrer">Abra o cadastro inicial do laboratório.</a></p>)}
            <button className="secondary" disabled={busy} onClick={() => { setOpen(false); setError(''); setNotice(''); }} style={{ marginTop: 16 }}>Fechar recuperação</button>
        </>}
    </section>;
}
