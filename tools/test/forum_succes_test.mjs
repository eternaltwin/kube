// Essai : « Messages au forum x20 » versé dès le 20e message, une seule fois. Serveur local (KUBE_DEV_LOGIN=1), base de TEST.
// usage (Docker) : docker compose exec app node tools/test/forum_succes_test.mjs
import pg from 'pg';
const SITE = (process.argv[2] || 'http://localhost:8080/kube/').replace(/\/?$/, '/');
const db = new pg.Client({ connectionString: process.env.KUBE_DB_URL });
await db.connect();
// maintenance locale coupée le temps de l'essai (réglages gardés 60 s par le serveur)
const maint = (await db.query("SELECT v FROM settings WHERE k = 'maintenance'")).rows[0]?.v ?? null;
if (maint !== null) { await db.query("DELETE FROM settings WHERE k = 'maintenance'"); await new Promise(r => setTimeout(r, 61000)); }
let cookie = '', fails = 0;
const call = async (a, b = {}) => {
	const r = await fetch(SITE + 'api/' + a, { method: 'POST', headers: { 'X-Kube': '1', 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(b) });
	for (const c of r.headers.getSetCookie()) cookie = (cookie ? cookie + '; ' : '') + c.split(';')[0];
	return r.json();
};
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (extra === undefined ? '' : ' -> ' + JSON.stringify(extra))); if (!cond) fails++; };
const me = async () => (await db.query('SELECT tokens, rewards_paid FROM players WHERE id = $1', [id])).rows[0];
const paidN = p => (JSON.parse(p.rewards_paid || '[]')).filter(k => k === 'posts:20').length;

const pseudo = 'Forum' + Math.random().toString(36).slice(2, 7);
// connexion de test du serveur local (KUBE_DEV_LOGIN=1) : crée le joueur
for (const c of (await fetch(SITE + 'dev/login?pseudo=' + pseudo, { redirect: 'manual' })).headers.getSetCookie()) cookie = (cookie ? cookie + '; ' : '') + c.split(';')[0];
const id = (await db.query('SELECT id FROM players WHERE pseudo = $1', [pseudo])).rows[0].id;
let tid = null;
try {
	tid = (await db.query("INSERT INTO forum_threads (title, player_id) VALUES ('Essai succès', $1) RETURNING id", [id])).rows[0].id;
	for (let k = 0; k < 18; k++) await db.query("INSERT INTO forum_posts (thread_id, player_id, text, created_at) VALUES ($1, $2, 'ancien', now() - interval '1 hour')", [tid, id]);
	await db.query('UPDATE players SET tokens = 0 WHERE id = $1', [id]);
	// anti-spam (quelques secondes entre deux messages) : le message précédent est vieilli d'une heure
	const wait = () => db.query("UPDATE forum_posts SET created_at = now() - interval '1 hour' WHERE thread_id = $1", [tid]);

	let r = await call('forum_reply', { id: tid, text: 'dix-neuvième' });
	let p = await me();
	ok(r.ok && paidN(p) === 0 && p.tokens === 0, '19 messages : pas encore de récompense', { r, ...p });

	await wait();
	r = await call('forum_reply', { id: tid, text: 'vingtième' });
	p = await me();
	ok(r.ok && paidN(p) === 1 && p.tokens === 50, '20e message : « Messages au forum x20 » versé tout de suite (+50)', { r, ...p });

	await wait();
	r = await call('forum_reply', { id: tid, text: 'vingt-et-unième' });
	p = await me();
	ok(r.ok && paidN(p) === 1 && p.tokens === 50, '21e message : rien de plus (pas payé deux fois)', { r, ...p });
} finally {
	if (tid) { await db.query('DELETE FROM forum_posts WHERE thread_id = $1', [tid]); await db.query('DELETE FROM forum_threads WHERE id = $1', [tid]); }
	await db.query('DELETE FROM wallet_history WHERE player_id = $1', [id]);
	await db.query('DELETE FROM notifs WHERE player_id = $1', [id]).catch(() => {});
	await db.query('DELETE FROM players WHERE id = $1', [id]);
	if (maint !== null) await db.query("INSERT INTO settings (k, v) VALUES ('maintenance', $1) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v", [maint]);
	await db.end();
}
console.log(fails ? `${fails} RATÉ(S)` : 'tout est OK');
process.exit(fails ? 1 : 0);
