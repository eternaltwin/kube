// Essai : Dolmen touché (action dolmen), jetons du premier contact ; pas de Dolmen fabriqué (mk) dans une zone publique.
// Base de TEST (crée deux comptes à mot de passe et des Dolmens loin de tout, puis les efface).
// usage (Docker) : docker compose exec app node tools/test/dolmen_test.mjs [http://localhost:8080/kube/]
import pg from 'pg';
import { hashPassword } from '../../server/core/passwords.mjs';
const SITE = (process.argv[2] || 'http://localhost:8080/kube/').replace(/\/?$/, '/');
const db = new pg.Client({ connectionString: process.env.KUBE_DB_URL });
await db.connect();
let cookie = '', fails = 0;
const call = async (a, b = {}) => {
	const r = await fetch(SITE + 'api/' + a, { method: 'POST', headers: { 'X-Kube': '1', 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(b) });
	for (const c of r.headers.getSetCookie()) cookie = (cookie ? cookie + '; ' : '') + c.split(';')[0];
	return r.json();
};
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (extra === undefined ? '' : ' -> ' + JSON.stringify(extra))); if (!cond) fails++; };
const addr = (x, y, z) => [Math.floor(x / 256), Math.floor(y / 256), (x & 255) | ((y & 255) << 8) | (z << 16)];
const put = (x, y, z, b, pid = null) => db.query(`INSERT INTO world_edits (gx, gy, addr, block, player_id) VALUES ($1, $2, $3, $4, $5)
	ON CONFLICT (gx, gy, addr) DO UPDATE SET block = EXCLUDED.block, player_id = EXCLUDED.player_id`, [...addr(x, y, z), b, pid]);
const block = async (x, y, z) => (await db.query('SELECT block FROM world_edits WHERE gx = $1 AND gy = $2 AND addr = $3', addr(x, y, z))).rows[0]?.block ?? null;

const pseudo = 'Dol' + Math.random().toString(36).slice(2, 7);
const other = 'Loc' + Math.random().toString(36).slice(2, 7);
const ins = async p => (await db.query('INSERT INTO players (pseudo, pass_hash) VALUES ($1, $2) RETURNING id', [p, await hashPassword('motdepasse123')])).rows[0].id;
const id = await ins(pseudo), oid = await ins(other);
const ZX = 300, ZY = 300, X0 = ZX * 32, Y0 = ZY * 32;   // zone loin de tout
const A = [X0 + 10, Y0 + 10], B = [X0 + 20, Y0 + 20], Z = 20;   // tours de Dolmen (3 kubes), dans la même zone
const cells = [];
for (const [x, y] of [A, B]) for (let k = 0; k < 3; k++) cells.push([x, y, Z + k]);
try {
	await call('login', { pseudo, pass: 'motdepasse123' });
	const play = (await call('play', { tz: -60 })).play;
	ok(!!play, 'partie ouverte');
	const pos = [A[0] + 2.5, A[1] + 0.5, Z];
	await db.query(`UPDATE players SET px = $1, py = $2, pz = $3, pos_at = now() AT TIME ZONE 'utc' WHERE id = $4`, [...pos, id]);
	for (let k = 0; k < 3; k++) await put(A[0], A[1], Z + k, 56, oid);
	for (let k = 0; k < 3; k++) await put(B[0], B[1], Z + k, 56, oid);
	// Dolmen touché : des jetons la première fois, seulement s'il fait apparaître de nouvelles zones sur la carte
	{
		await db.query('UPDATE players SET discovered = NULL WHERE id = $1', [id]);
		const t1 = await call('dolmen', { x: A[0], y: A[1], z: Z, play, pos });
		ok(t1.ok && t1.added > 0 && t1.won > 0, '1er Dolmen touché, nouvelles zones : jetons', { added: t1.added, won: t1.won });
		const pb = [B[0] + 2.5, B[1] + 0.5, Z];
		await db.query(`UPDATE players SET px = $1, py = $2, pz = $3, pos_at = now() AT TIME ZONE 'utc' WHERE id = $4`, [...pb, id]);
		const t2 = await call('dolmen', { x: B[0], y: B[1], z: Z, play, pos: pb });
		ok(t2.ok && t2.added === 0 && !t2.won, '2e Dolmen de la même zone, aucune nouvelle zone : pas de jetons', { added: t2.added, won: t2.won });
		await db.query(`UPDATE players SET px = $1, py = $2, pz = $3, pos_at = now() AT TIME ZONE 'utc' WHERE id = $4`, [...pos, id]);
	}
	// mégakube de Fragments de Dolmen (55) : refusé dans une zone publique (Le Marais Rose, -25, 11), accepté ailleurs
	const mkAt = async (ox, oy) => {
		for (let i = 0; i < 27; i++) { const c = [ox + i % 3, oy + Math.trunc(i / 3) % 3, Z + Math.trunc(i / 9)]; cells.push(c); await put(...c, 55, id); }
		for (let k = 0; k < 3; k++) cells.push([ox + 1, oy + 1, Z + k]);
		const p = [ox + 4.5, oy + 1.5, Z];
		await db.query(`UPDATE players SET px = $1, py = $2, pz = $3, pos_at = now() AT TIME ZONE 'utc', mk_day = 0 WHERE id = $4`, [...p, id]);
		return call('mk', { x: ox, y: oy, z: Z, id: 55, play, pos: p });
	};
	const PX = -25 * 32 + 10, PY = 11 * 32 + 10;
	let r = await mkAt(PX, PY);
	ok(/zone publique/.test(r.error || ''), 'Dolmen fabriqué dans une zone publique : refusé', r);
	ok((await block(PX, PY, Z)) === 55 && (await block(PX + 1, PY + 1, Z + 1)) === 55, 'zone publique : les 27 kubes restent');
	r = await mkAt(X0 + 64 + 10, Y0 + 10);
	ok(r.ok && (await block(X0 + 64 + 11, Y0 + 11, Z + 2)) === 56, 'Dolmen fabriqué hors zone publique : accepté', r);
} finally {
	for (const c of cells) {
		const a = addr(...c);
		await db.query('DELETE FROM world_edits WHERE gx = $1 AND gy = $2 AND addr = $3', a);
		await db.query('DELETE FROM edit_log WHERE gx = $1 AND gy = $2 AND addr = $3', a);
	}
	await db.query('DELETE FROM dolmen_touched WHERE player_id = ANY($1)', [[id, oid]]);
	await db.query('DELETE FROM wallet_history WHERE player_id = ANY($1)', [[id, oid]]).catch(() => { });
	await db.query('DELETE FROM players WHERE id = ANY($1)', [[id, oid]]);
	await db.end();
}
console.log(fails ? `${fails} essai(s) raté(s)` : 'Tout est bon.');
process.exit(fails ? 1 : 0);
