// Essai : compteurs des récompenses (forum, béton, ventes, exils) donnés au joueur lui-même, jamais aux autres. Serveur local
// (KUBE_DEV_LOGIN=1), base de TEST. usage (Docker) : docker compose exec app node tools/test/stats_privees_test.mjs
import pg from 'pg';
const SITE = (process.argv[2] || 'http://localhost:8080/kube/').replace(/\/?$/, '/');
const db = new pg.Client({ connectionString: process.env.KUBE_DB_URL });
await db.connect();
let fails = 0;
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (extra === undefined ? '' : ' -> ' + JSON.stringify(extra))); if (!cond) fails++; };
const client = () => {
	let cookie = '';
	const keep = r => { for (const c of r.headers.getSetCookie()) cookie = (cookie ? cookie + '; ' : '') + c.split(';')[0]; };
	return {
		login: async pseudo => { keep(await fetch(SITE + 'dev/login?pseudo=' + pseudo, { redirect: 'manual' })); return (await db.query('SELECT id FROM players WHERE pseudo = $1', [pseudo])).rows[0].id; },
		call: async (a, b = {}) => { const r = await fetch(SITE + 'api/' + a, { method: 'POST', headers: { 'X-Kube': '1', 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(b) }); keep(r); return r.json(); },
	};
};
const rnd = Math.random().toString(36).slice(2, 7), A = client(), B = client(), V = client();
const a = await A.login('Stat' + rnd), b = await B.login('Vois' + rnd);
let tid = null;
try {
	const same = (s, w) => !!s && ['posts', 'beton', 'sold', 'exiles'].every(k => s[k] === w[k]);
	let r = await A.call('rewards');
	ok(same(r.stats, { posts: 0, beton: 0, sold: 0, exiles: 0 }), 'nouveau joueur : tout à zéro', r.stats);

	await db.query('UPDATE players SET beton_placed = 37, exiles_total = 3 WHERE id = $1', [a]);
	await db.query("INSERT INTO wallet_history (player_id, n, label) VALUES ($1, 40, 'Vente : 4 × Or'), ($1, 5, 'Vente : 1 × Or'), ($1, 100, 'Bonus du jour'), ($1, -30, 'Achat')", [a]);
	r = await A.call('forum_new', { title: 'Essai compteurs', text: 'premier' });
	tid = (await db.query('SELECT id FROM forum_threads WHERE player_id = $1', [a])).rows[0]?.id;
	await db.query("INSERT INTO forum_posts (thread_id, player_id, text, hidden) VALUES ($1, $2, 'réponse', 0), ($1, $2, 'effacée', 1), ($1, $3, 'voisin', 0)", [tid, a, b]);
	r = await A.call('rewards');
	ok(same(r.stats, { posts: 2, beton: 37, sold: 45, exiles: 3 }), 'ses compteurs : sujet + réponse, sans le message effacé ; ventes seules', r.stats);

	r = await B.call('rewards', { id: a });
	ok(same(r.stats, { posts: 1, beton: 0, sold: 0, exiles: 0 }), 'un autre joueur ne reçoit que les siens, même en donnant un numéro', r.stats);
	r = await V.call('rewards');
	ok(!!r.list && r.stats === undefined, 'visiteur sans compte : aucun compteur');
	for (const [who, c] of [['un autre joueur', B], ['un visiteur', V], ['lui-même', A]]) {
		r = await c.call('player_page', { id: a });
		ok(r.player?.id === a && !['posts', 'beton', 'sold', 'exiles'].some(k => k in r.state.stats) && r.stats === undefined, `fiche publique vue par ${who} : aucun de ces compteurs`);
	}
} finally {
	if (tid) { await db.query('DELETE FROM forum_posts WHERE thread_id = $1', [tid]); await db.query('DELETE FROM forum_threads WHERE id = $1', [tid]); }
	for (const t of ['wallet_history', 'notifs']) await db.query(`DELETE FROM ${t} WHERE player_id = ANY($1)`, [[a, b]]);
	await db.query('DELETE FROM players WHERE id = ANY($1)', [[a, b]]);
	await db.end();
}
console.log(fails ? `${fails} RATÉ(S)` : 'tout est OK');
process.exit(fails ? 1 : 0);
