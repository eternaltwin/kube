// Essai : mégakube de Forum (action mk, 27 kubes Forum) : la zone gagne un forum permanent, ouvert sur place sans kube Forum (zforum,
// zforum_post) et signalé au jeu (poll) ; droits en zone louée, zone publique refusée, une seule fois par zone sans perdre de kubes.
// Base de TEST (crée deux comptes à mot de passe, une location et des kubes loin de tout, puis les efface).
// usage (Docker) : docker compose exec app node tools/test/megakube_forum_test.mjs [http://localhost:8080/kube/]
import pg from 'pg';
import { hashPassword } from '../../server/core/passwords.mjs';
const SITE = (process.argv[2] || 'http://localhost:8080/kube/').replace(/\/?$/, '/');
const db = new pg.Client({ connectionString: process.env.KUBE_DB_URL });
await db.connect();
let fails = 0;
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (extra === undefined ? '' : ' -> ' + JSON.stringify(extra).slice(0, 300))); if (!cond) fails++; };
const addr = (x, y, z) => [Math.floor(x / 256), Math.floor(y / 256), (x & 255) | ((y & 255) << 8) | (z << 16)];
const cells = new Set();
const put = (x, y, z, b, pid = null) => { cells.add(`${x},${y},${z}`); return db.query(`INSERT INTO world_edits (gx, gy, addr, block, player_id) VALUES ($1, $2, $3, $4, $5)
	ON CONFLICT (gx, gy, addr) DO UPDATE SET block = EXCLUDED.block, player_id = EXCLUDED.player_id`, [...addr(x, y, z), b, pid]); };
const block = async (x, y, z) => (await db.query('SELECT block FROM world_edits WHERE gx = $1 AND gy = $2 AND addr = $3', addr(x, y, z))).rows[0]?.block ?? null;
async function joueur(nom) {
	const pseudo = nom + Math.random().toString(36).slice(2, 7);
	const id = (await db.query('INSERT INTO players (pseudo, pass_hash) VALUES ($1, $2) RETURNING id', [pseudo, await hashPassword('motdepasse123')])).rows[0].id;
	let cookie = '';
	const call = async (a, b = {}) => {
		const r = await fetch(SITE + 'api/' + a, { method: 'POST', headers: { 'X-Kube': '1', 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(b) });
		for (const c of r.headers.getSetCookie()) cookie = (cookie ? cookie + '; ' : '') + c.split(';')[0];
		return r.json();
	};
	await call('login', { pseudo, pass: 'motdepasse123' });
	const play = (await call('play', { tz: -60 })).play, j = { id, pseudo, pos: null };
	j.at = async (x, y, z) => { j.pos = [x, y, z]; await db.query(`UPDATE players SET px = $1, py = $2, pz = $3, pos_at = now() AT TIME ZONE 'utc', mk_day = 0 WHERE id = $4`, [x, y, z, id]); };
	j.call = (a, b = {}) => call(a, { play, pos: j.pos, ...b });
	j.row = async c => (await db.query(`SELECT ${c} AS v FROM players WHERE id = $1`, [id])).rows[0].v;
	return j;
}
const ZX = 340, ZY = 340, Z = 20;   // zone loin de tout
const J = await joueur('For'), L = await joueur('Lou');
const count = async (ox, oy) => { let n = 0; for (let i = 0; i < 27; i++) if (await block(ox + i % 3, oy + Math.trunc(i / 3) % 3, Z + Math.trunc(i / 9)) === 70) n++; return n; };
// J fabrique le mégakube au milieu de la zone zx, zy ; renvoie la réponse et les kubes Forum restants
const mk = async (zx, zy) => {
	const ox = zx * 32 + 10, oy = zy * 32 + 10;
	for (let i = 0; i < 27; i++) await put(ox + i % 3, oy + Math.trunc(i / 3) % 3, Z + Math.trunc(i / 9), 70, J.id);
	await J.at(ox + 5.5, oy + 1.5, Z);
	return { r: await J.call('mk', { x: ox, y: oy, z: Z, id: 70 }), left: await count(ox, oy) };
};
const wipe = async (zx, zy) => { const ox = zx * 32 + 10, oy = zy * 32 + 10; for (let i = 0; i < 27; i++) await put(ox + i % 3, oy + Math.trunc(i / 3) % 3, Z + Math.trunc(i / 9), 0); };
const rights = r => db.query('UPDATE rentals SET rights = $1 WHERE zx = $2 AND zy = $3', [JSON.stringify(r), ZX, ZY]);
const zf = (j, extra) => j.call(extra ? 'zforum_post' : 'zforum', { zx: ZX, zy: ZY, ...extra });
try {
	let n = await mk(-25, 11);
	ok(/zone publique/.test(n.r.error || '') && n.left === 27, 'zone publique : refusé, les 27 kubes restent', n);
	await db.query(`INSERT INTO rentals (zx, zy, player_id, until, rights) VALUES ($1, $2, $3, now() + interval '10 days', '[]')`, [ZX, ZY, L.id]);
	n = await mk(ZX, ZY);
	ok(/autre joueur/.test(n.r.error || '') && n.left === 27, 'zone louée, sans droits : refusé', n);
	await rights([{ name: J.pseudo, put: 0, take: 1 }]);
	n = await mk(ZX, ZY);
	ok(/autre joueur/.test(n.r.error || '') && n.left === 27, 'zone louée, droit de prendre seulement : refusé', n);
	await rights([{ name: J.pseudo, put: 1, take: 1 }]);
	const total = await J.row('mk_total');
	n = await mk(ZX, ZY);
	ok(n.r.ok && n.r.forum?.join() === `${ZX},${ZY}` && n.left === 0, 'droit de construire : forum permanent, le mégakube disparaît', n);
	ok(await J.row('mk_total') === total + 1 && await J.row('mk_day') === 1, 'compté dans les mégakubes du jour et le total');
	n = await mk(ZX, ZY);
	ok(/déjà un forum/.test(n.r.error || '') && n.left === 27, 'deuxième dans la même zone : refusé, les 27 kubes restent', n);
	await wipe(ZX, ZY);

	// un visiteur sans aucun droit, sur place, sans kube Forum dans la zone
	await L.at(ZX * 32 + 5.5, ZY * 32 + 5.5, Z);
	await db.query('DELETE FROM rentals WHERE zx = $1 AND zy = $2', [ZX, ZY]);
	let r = await L.call('poll', { pos: [...L.pos, 0], rev: 0 });
	ok(r.forum?.join() === `${ZX},${ZY}`, 'le jeu apprend que la zone a un forum (même la location finie)', r.forum);
	r = await zf(L);
	ok(Array.isArray(r.posts), 'forum ouvert sans kube Forum', r);
	r = await zf(L, { text: 'Bonjour la zone' });
	ok(r.posts?.length === 1, 'message écrit', r.posts?.length);
	r = await L.call('zforum_delete', { id: r.posts?.[0].id });
	ok(r.ok && (await zf(L)).posts.length === 0, 'message effacé par son auteur');
	await L.at(ZX * 32 - 5.5, ZY * 32 + 5.5, Z);
	r = await L.call('poll', { pos: [...L.pos, 0], rev: 0 });
	ok(!r.forum, 'zone d\'à côté : pas de forum', r.forum);
	r = await zf(L);
	ok(/sur place/.test(r.error || ''), 'depuis la zone d\'à côté : toujours fermé à distance', r);
	r = await L.call('zforum', { zx: ZX - 1, zy: ZY });
	ok(/aucun kube Forum/.test(r.error || ''), 'zone sans kube Forum ni forum permanent : fermé, comme avant', r);
	// zone non habitée : tout le monde peut y construire
	n = await mk(ZX + 3, ZY);
	ok(n.r.ok && n.left === 0, 'zone non habitée : accepté', n);
} finally {
	for (const c of cells) {
		const a = addr(...c.split(',').map(Number));
		await db.query('DELETE FROM world_edits WHERE gx = $1 AND gy = $2 AND addr = $3', a);
		await db.query('DELETE FROM edit_log WHERE gx = $1 AND gy = $2 AND addr = $3', a);
	}
	await db.query('DELETE FROM rentals WHERE zx = $1 AND zy = $2', [ZX, ZY]);
	await db.query('DELETE FROM zone_forums WHERE zx = ANY($1) AND zy = $2', [[ZX, ZX + 3], ZY]);
	for (const t of ['zone_posts', 'wallet_history', 'cheat_log']) await db.query(`DELETE FROM ${t} WHERE player_id = ANY($1)`, [[J.id, L.id]]);
	await db.query('DELETE FROM players WHERE id = ANY($1)', [[J.id, L.id]]);
	await db.end();
}
console.log(fails ? `${fails} essai(s) raté(s)` : 'Tout est bon.');
process.exit(fails ? 1 : 0);
