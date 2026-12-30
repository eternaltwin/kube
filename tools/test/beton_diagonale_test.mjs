// Essai : un kube béton se pose contre un autre béton, diagonales comprises (les 26 cases autour), et nulle part ailleurs.
// Base de TEST (crée un compte, une location et des kubes loin de tout, puis les efface).
// usage (Docker) : docker compose exec app node tools/test/beton_diagonale_test.mjs [http://localhost:8080/kube/]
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
const ok = (cond, what, extra) => { console.log((cond ? 'OK   ' : 'RATÉ ') + what + (cond || extra === undefined ? '' : ' -> ' + JSON.stringify(extra))); if (!cond) fails++; };
const addr = (x, y, z) => [Math.floor(x / 256), Math.floor(y / 256), (x & 255) | ((y & 255) << 8) | (z << 16)];
const put = (x, y, z, b) => db.query(`INSERT INTO world_edits (gx, gy, addr, block) VALUES ($1, $2, $3, $4)
	ON CONFLICT (gx, gy, addr) DO UPDATE SET block = EXCLUDED.block`, [...addr(x, y, z), b]);

const pseudo = 'Diag' + Math.random().toString(36).slice(2, 7);
const id = (await db.query('INSERT INTO players (pseudo, pass_hash) VALUES ($1, $2) RETURNING id', [pseudo, await hashPassword('motdepasse123')])).rows[0].id;
const ZX = 312, ZY = 300, X = ZX * 32 + 10, Y = ZY * 32 + 10, Z = 20, BOIS = 5;
const R = 3, cells = [];
for (let dx = -R; dx <= R; dx++) for (let dy = -R; dy <= R; dy++) for (let dz = -R; dz <= R; dz++) cells.push([dx, dy, dz]);
try {
	await call('login', { pseudo, pass: 'motdepasse123' });
	const play = (await call('play', { tz: -60 })).play;
	await db.query(`INSERT INTO rentals (zx, zy, player_id, until, rights) VALUES ($1, $2, $3, now() + interval '10 days', '[]')`, [ZX, ZY, id]);
	const pos = [X + 0.5, Y + 0.5, Z + 1];
	await db.query(`UPDATE players SET inv = '{"1": 90}', px = $1, py = $2, pz = $3, pos_at = now() AT TIME ZONE 'utc', energy_used = 0 WHERE id = $4`, [...pos, id]);
	// un béton au centre, seul ; un kube ordinaire contre la face du dessus (ou du dessous) de la case visée, pour qu'elle ne soit pas
	// « dans le vide »
	const essai = async (dx, dy, dz) => {
		for (const [a, b, c] of cells) await put(X + a, Y + b, Z + c, a || b || c ? 0 : 1);
		await put(X + dx, Y + dy, Z + dz + (dz < 0 ? -1 : 1), BOIS);
		await db.query('UPDATE players SET energy_used = 0 WHERE id = $1', [id]);   // (l'énergie n'est pas le sujet)
		const r = await call('set', { play, edits: [[X + dx, Y + dy, Z + dz, 1, 0, 0, ...pos]] });
		return r.refused ? r.refused[0]?.[3] ?? null : r;
	};
	const bad = [];
	for (const [dx, dy, dz] of cells) if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) === 1) { const w = await essai(dx, dy, dz); if (w !== null) bad.push([dx, dy, dz, w]); }
	ok(!bad.length, 'les 26 cases autour du béton (faces, arêtes, coins) : acceptées', bad);
	const far = [];
	for (const d of [[2, 0, 0], [2, 2, 0], [2, 1, 1], [0, 0, 2], [1, -2, -1], [-2, -2, 2]]) { const w = await essai(...d); if (w !== 'beton') far.push([...d, w]); }
	ok(!far.length, 'à deux cases du béton : refusé (beton)', far);
	for (const [a, b, c] of cells) await put(X + a, Y + b, Z + c, a || b || c ? 0 : 1);
	const seul = (await call('set', { play, edits: [[X + 1, Y + 1, Z + 1, 1, 0, 0, ...pos]] })).refused?.[0]?.[3];
	ok(seul === 'flottant', 'coin du dessus sans aucun kube contre lui : toujours refusé (dans le vide)', seul);
	const n = (await db.query("SELECT kind, detail FROM cheat_log WHERE player_id = $1 AND kind NOT IN ('beton', 'flottant')", [id])).rows;
	ok(!n.length, 'aucune autre note de triche', n);
} finally {
	for (const [a, b, c] of cells) {
		const q = addr(X + a, Y + b, Z + c);
		await db.query('DELETE FROM world_edits WHERE gx = $1 AND gy = $2 AND addr = $3', q);
		await db.query('DELETE FROM edit_log WHERE gx = $1 AND gy = $2 AND addr = $3', q);
	}
	await db.query('DELETE FROM rentals WHERE zx = $1 AND zy = $2', [ZX, ZY]);
	await db.query('DELETE FROM players WHERE id = $1', [id]);
	await db.end();
}
console.log(fails ? `${fails} essai(s) raté(s)` : 'Tout est bon.');
process.exit(fails ? 1 : 0);
