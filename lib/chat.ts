import { sqlite } from './local-env.ts';
import { isReserveAdmin } from './reserve-admin.ts';
import type { Member } from './queue.ts';
import { RETENTION_MS } from './retention.ts';

sqlite.exec(`CREATE TABLE IF NOT EXISTS chat_messages (
 id INTEGER PRIMARY KEY AUTOINCREMENT, sender TEXT NOT NULL, sender_name TEXT NOT NULL,
 recipient TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL, client_id TEXT NOT NULL,
 UNIQUE(sender, client_id));
 CREATE INDEX IF NOT EXISTS chat_recipient_id ON chat_messages(recipient,id);
 CREATE INDEX IF NOT EXISTS chat_sender_id ON chat_messages(sender,id);
 CREATE INDEX IF NOT EXISTS chat_created ON chat_messages(created);
 CREATE INDEX IF NOT EXISTS chat_inbox_range ON chat_messages(recipient,sender,id,created);
 CREATE INDEX IF NOT EXISTS chat_general_range ON chat_messages(recipient,id,created,sender);
 CREATE INDEX IF NOT EXISTS chat_sender_recipient_created ON chat_messages(sender,recipient,created);
 CREATE TABLE IF NOT EXISTS chat_reads (member TEXT NOT NULL, conversation TEXT NOT NULL,
 last_id INTEGER NOT NULL, PRIMARY KEY(member,conversation));`);

export type ChatMessage = { id: number; sender: string; sender_name: string; recipient: string; body: string; created: number };
export type ChatContact = { id: string; name: string; active: boolean };
export type ChatSummary = { contacts: ChatContact[]; unread: Record<string, number>; latest: ChatMessage | null; cutoff: number };
export type ChatSnapshot = ChatSummary & { messages: ChatMessage[]; hasOlder: boolean };
const columns = 'id,sender,sender_name,recipient,body,created';
export function canChat(member: Member) { return member.role !== 'tv' && member.role !== 'kiosk' && !isReserveAdmin(member); }
function members(): Member[] {
 const row = sqlite.prepare("SELECT data FROM unit_state WHERE id='unit'").get();
 return row ? (JSON.parse(String(row.data)).members ?? []) : [];
}
function authorize(actor: Member) {
 const team = members();
 if (!canChat(actor) || !team.some(m => m.email === actor.email && canChat(m))) throw Error('Chat indisponível para este acesso.');
 return team;
}
function clause(actor: Member, conversation: string) {
 return conversation === 'general'
  ? { sql: "recipient='general'", args: [] as string[] }
  : { sql: '(sender=? AND recipient=? OR sender=? AND recipient=?)', args: [actor.email, conversation, conversation, actor.email] };
}
export function chatSummary(actor: Member, now = Date.now()): ChatSummary {
 const team = authorize(actor), cutoff = now - RETENTION_MS;
 const contacts: ChatContact[] = team.filter(m => m.email !== actor.email && canChat(m)).map(m => ({ id: m.email, name: m.name, active: true }));
 // Keep an existing private conversation readable after its contact is removed.
 const outgoing = sqlite.prepare("SELECT DISTINCT recipient FROM chat_messages WHERE sender=? AND recipient!='general' AND created>?").all(actor.email, cutoff);
 const incoming = sqlite.prepare('SELECT sender,MAX(id) id FROM chat_messages WHERE recipient=? AND created>? GROUP BY sender').all(actor.email, cutoff);
 for (const row of outgoing) if (!contacts.some(c => c.id === row.recipient)) contacts.push({ id: String(row.recipient), name: 'Acesso removido', active: false });
 for (const row of incoming) {
  const contact = contacts.find(c => c.id === row.sender);
  if (!contact?.active) {
   const name = String(sqlite.prepare('SELECT sender_name FROM chat_messages WHERE id=?').get(row.id)!.sender_name);
   if (contact) contact.name = name; else contacts.push({ id: String(row.sender), name, active: false });
  }
 }
 const reads = new Map(sqlite.prepare('SELECT conversation,last_id FROM chat_reads WHERE member=?').all(actor.email).map(r => [String(r.conversation), Number(r.last_id)]));
 const unread: Record<string, number> = {};
 let latest: ChatMessage | null = null;
 // Each conversation uses an indexed id range, instead of a correlated lookup per message.
 for (const conversation of ['general', ...contacts.map(c => c.id)]) {
  const general = conversation === 'general';
  const where = general ? "recipient='general' AND sender!=?" : 'recipient=? AND sender=?';
  const args = [...(general ? [actor.email] : [actor.email, conversation]), reads.get(conversation) ?? 0, cutoff];
  const count = Number(sqlite.prepare(`SELECT COUNT(*) n FROM chat_messages WHERE ${where} AND id>? AND created>?`).get(...args)!.n);
  if (!count) continue;
  unread[conversation] = count;
  const message = sqlite.prepare(`SELECT ${columns} FROM chat_messages WHERE ${where} AND id>? AND created>? ORDER BY id DESC LIMIT 1`).get(...args) as ChatMessage;
  if (message && (!latest || message.id > latest.id)) latest = message;
 }
 return { contacts, unread, latest, cutoff };
}
export function chatSnapshot(actor: Member, conversation = 'general', before = 0, now = Date.now()): ChatSnapshot {
 const summary = chatSummary(actor, now);
 const scope = clause(actor, conversation);
 const rows = sqlite.prepare(`SELECT ${columns} FROM chat_messages WHERE ${scope.sql} AND created>? ${before ? 'AND id<?' : ''} ORDER BY id DESC LIMIT 101`).all(...scope.args, summary.cutoff, ...(before ? [before] : [])) as ChatMessage[];
 return { ...summary, messages: rows.slice(0, 100).reverse(), hasOlder: rows.length > 100 };
}
export function sendChat(actor: Member, recipient: string, body: string, clientId: string) {
 authorize(actor);
 body = body.trim();
 if (!body || body.length > 2000) throw Error('Escreva uma mensagem de até 2.000 caracteres.');
 if (recipient !== 'general' && !members().some(m => m.email === recipient && m.email !== actor.email && canChat(m))) throw Error('Este contato não está disponível.');
 sqlite.prepare('INSERT INTO chat_messages(sender,sender_name,recipient,body,created,client_id) VALUES(?,?,?,?,?,?) ON CONFLICT(sender,client_id) DO NOTHING').run(actor.email, actor.name, recipient, body, Date.now(), clientId);
}
export function readChat(actor: Member, conversation: string, through: number) {
 authorize(actor);
 const scope = clause(actor, conversation);
 const row = sqlite.prepare(`SELECT MAX(id) AS id FROM chat_messages WHERE ${scope.sql} AND id<=? AND created>?`).get(...scope.args, through, Date.now() - RETENTION_MS);
 if (row?.id) sqlite.prepare('INSERT INTO chat_reads VALUES(?,?,?) ON CONFLICT(member,conversation) DO UPDATE SET last_id=MAX(last_id,excluded.last_id)').run(actor.email, conversation, Number(row.id));
}
